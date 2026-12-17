#!/usr/bin/env python3
"""
CHEATLAB Kaggle reverse WebSocket agent.

Run this after the local OpenAI-compatible FastAPI server has started. The agent
opens an outbound WSS connection to CHEATLAB, so Kaggle does not need a public
tunnel URL or an inbound port.

Environment:
  KAGGLE_TUNNEL_SECRET  same secret configured on the Cloudflare Worker
  KAGGLE_TUNNEL_URL     optional; defaults to the CHEATLAB Worker endpoint
  KAGGLE_LOCAL_API_BASE optional; defaults to http://127.0.0.1:8000
"""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import random
import signal
import time
from typing import Any

import httpx
import websockets

LOG = logging.getLogger("cheatlab-kaggle-tunnel")
DEFAULT_WS_URL = "wss://cheatlab.tatarhost.workers.dev/api/kaggle-ai/tunnel/ws"
DEFAULT_LOCAL_API = "http://127.0.0.1:8000"
MAX_FRAME_BYTES = 24 * 1024 * 1024
CHUNK_BYTES = 32 * 1024

def encode_frame(value: dict[str, Any]) -> str:
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)

def decode_body(value: Any) -> bytes:
    if not isinstance(value, str) or len(value) > MAX_FRAME_BYTES:
        raise ValueError("invalid request body frame")
    return base64.b64decode(value, validate=True) if value else b""

def allowed_path(path: Any) -> bool:
    if not isinstance(path, str) or len(path) > 4096 or not path.startswith("/") or path.startswith("//"):
        return False
    if "\\" in path or "\r" in path or "\n" in path:
        return False
    clean = path.split("?", 1)[0]
    if any(part in (".", "..") for part in clean.split("/")):
        return False
    return clean.startswith("/v1/") or clean in {
        "/api/status", "/api/logs", "/api/control/restart", "/api/control/stop"
    }

def forwarded_headers(raw: Any) -> dict[str, str]:
    if not isinstance(raw, dict):
        return {}
    result: dict[str, str] = {}
    allowed = {
        "accept": "Accept",
        "content-type": "Content-Type",
        "authorization": "Authorization",
        "x-admin-token": "X-Admin-Token",
    }
    for key, target in allowed.items():
        value = raw.get(key) or raw.get(key.lower())
        if isinstance(value, str) and len(value) <= 4096 and "\r" not in value and "\n" not in value:
            result[target] = value
    result["Accept-Encoding"] = "identity"
    return result

async def send_json(ws: Any, lock: asyncio.Lock, frame: dict[str, Any]) -> None:
    async with lock:
        await ws.send(encode_frame(frame))

async def serve_request(
    ws: Any,
    send_lock: asyncio.Lock,
    client: httpx.AsyncClient,
    frame: dict[str, Any],
) -> None:
    request_id = frame.get("id")
    if not isinstance(request_id, str) or len(request_id) > 80:
        return
    method = str(frame.get("method", "GET")).upper()
    path = frame.get("path")
    if method not in {"GET", "POST", "DELETE"} or not allowed_path(path):
        await send_json(ws, send_lock, {
            "type": "res_error", "id": request_id, "status": 400, "error": "Invalid local API request"
        })
        return

    try:
        body = decode_body(frame.get("body_b64", ""))
        headers = forwarded_headers(frame.get("headers"))
        async with client.stream(method, path, headers=headers, content=body or None) as response:
            response_headers: dict[str, str] = {}
            for name in ("content-type", "x-request-id", "retry-after"):
                value = response.headers.get(name)
                if value:
                    response_headers[name] = value

            await send_json(ws, send_lock, {
                "type": "res_start",
                "id": request_id,
                "status": response.status_code,
                "headers": response_headers,
            })

            async for chunk in response.aiter_bytes(chunk_size=CHUNK_BYTES):
                if not chunk:
                    continue
                await send_json(ws, send_lock, {
                    "type": "res_chunk",
                    "id": request_id,
                    "data_b64": base64.b64encode(chunk).decode("ascii"),
                })

            await send_json(ws, send_lock, {"type": "res_end", "id": request_id})
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        LOG.warning("local request %s failed: %s", request_id, str(exc)[:240])
        try:
            await send_json(ws, send_lock, {
                "type": "res_error",
                "id": request_id,
                "status": 502,
                "error": "Kaggle local API request failed",
            })
        except Exception:
            pass

async def heartbeat(ws: Any, send_lock: asyncio.Lock) -> None:
    while True:
        await asyncio.sleep(25)
        await send_json(ws, send_lock, {"type": "ping", "at": int(time.time() * 1000)})

async def connect_once(ws_url: str, secret: str, local_api: str) -> None:
    headers = {"Authorization": f"Bearer {secret}"}
    options = {
        "ping_interval": 20,
        "ping_timeout": 30,
        "close_timeout": 10,
        "max_size": 32 * 1024 * 1024,
        "open_timeout": 25,
    }
    # websockets 14+ renamed extra_headers to additional_headers.
    try:
        connection = websockets.connect(ws_url, additional_headers=headers, **options)
    except TypeError:
        connection = websockets.connect(ws_url, extra_headers=headers, **options)

    tasks: dict[str, asyncio.Task[Any]] = {}
    send_lock = asyncio.Lock()
    timeout = httpx.Timeout(connect=20, read=None, write=60, pool=20)

    async with httpx.AsyncClient(base_url=local_api.rstrip("/"), timeout=timeout, follow_redirects=False) as client:
        async with connection as ws:
            LOG.info("Connected to CHEATLAB reverse tunnel; local API: %s", local_api)
            pulse = asyncio.create_task(heartbeat(ws, send_lock))
            try:
                async for message in ws:
                    if not isinstance(message, str) or len(message) > 1_000_000:
                        continue
                    try:
                        frame = json.loads(message)
                    except json.JSONDecodeError:
                        continue
                    kind = frame.get("type") if isinstance(frame, dict) else None

                    if kind == "req":
                        request_id = frame.get("id")
                        if not isinstance(request_id, str):
                            continue
                        old = tasks.get(request_id)
                        if old and not old.done():
                            old.cancel()
                        task = asyncio.create_task(serve_request(ws, send_lock, client, frame))
                        tasks[request_id] = task
                        task.add_done_callback(
                            lambda completed, rid=request_id: tasks.pop(rid, None)
                            if tasks.get(rid) is completed else None
                        )
                    elif kind == "cancel":
                        request_id = frame.get("id")
                        task = tasks.pop(request_id, None) if isinstance(request_id, str) else None
                        if task and not task.done():
                            task.cancel()
                    elif kind == "pong":
                        continue
            finally:
                pulse.cancel()
                for task in tasks.values():
                    if not task.done():
                        task.cancel()
                if tasks:
                    await asyncio.gather(*tasks.values(), return_exceptions=True)
                LOG.warning("CHEATLAB tunnel disconnected")

async def main() -> None:
    secret = os.environ.get("KAGGLE_TUNNEL_SECRET", "").strip()
    if len(secret) < 32:
        raise SystemExit("Set KAGGLE_TUNNEL_SECRET to the same random secret configured in Cloudflare Worker.")
    ws_url = os.environ.get("KAGGLE_TUNNEL_URL", DEFAULT_WS_URL).strip()
    local_api = os.environ.get("KAGGLE_LOCAL_API_BASE", DEFAULT_LOCAL_API).strip()
    if not ws_url.startswith("wss://"):
        raise SystemExit("KAGGLE_TUNNEL_URL must start with wss://")
    if not local_api.startswith(("http://127.0.0.1", "http://localhost", "http://[::1]")):
        raise SystemExit("KAGGLE_LOCAL_API_BASE must point to a local loopback API endpoint.")

    delay = 2.0
    while True:
        try:
            await connect_once(ws_url, secret, local_api)
            delay = 2.0
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            LOG.warning("Tunnel connection failed: %s", str(exc)[:240])
        sleep_for = min(60.0, delay) + random.random()
        LOG.info("Reconnecting in %.1f seconds", sleep_for)
        await asyncio.sleep(sleep_for)
        delay = min(60.0, delay * 2)

if __name__ == "__main__":
    logging.basicConfig(
        level=os.environ.get("LOG_LEVEL", "INFO"),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        LOG.info("Stopped")
