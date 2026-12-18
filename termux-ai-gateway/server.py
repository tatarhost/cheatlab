#!/usr/bin/env python3
"""LAN bridge from Spisal OS to a local OpenAI-compatible model server."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
import argparse, json, os, socket

MAX_BODY = 16 * 1024 * 1024

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    upstream = "http://127.0.0.1:8000"
    token = ""

    def log_message(self, fmt, *args):
        print("[Spisal AI] " + (fmt % args), flush=True)

    def send_json(self, status, value):
        raw = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def authorized(self):
        return not self.token or self.headers.get("Authorization", "") == "Bearer " + self.token

    def do_GET(self):
        if not self.authorized():
            return self.send_json(401, {"error": {"message": "Invalid gateway token"}})
        if self.path == "/health":
            try:
                req = Request(self.upstream + "/health", headers={"Accept": "application/json"})
                with urlopen(req, timeout=4) as response:
                    return self.send_json(200, {"ok": True, "gateway": "spisal-termux",
                                                "upstream": self.upstream, "upstream_status": response.status})
            except Exception as exc:
                return self.send_json(503, {"ok": False, "gateway": "spisal-termux",
                                            "upstream": self.upstream, "error": str(exc)[:240]})
        if self.path == "/":
            return self.send_json(200, {"name": "Spisal OS Termux AI Gateway",
                                        "health": "/health", "models": "/v1/models",
                                        "api": "OpenAI-compatible /v1/*"})
        self.proxy()

    def do_POST(self):
        if not self.authorized():
            return self.send_json(401, {"error": {"message": "Invalid gateway token"}})
        self.proxy()

    def proxy(self):
        path = urlsplit(self.path).path
        if not path.startswith("/v1/") or ".." in path:
            return self.send_json(404, {"error": {"message": "Only /v1/* endpoints are proxied"}})
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.send_json(400, {"error": {"message": "Invalid Content-Length"}})
        if size < 0 or size > MAX_BODY:
            return self.send_json(413, {"error": {"message": "Request too large"}})
        body = self.rfile.read(size) if size else None
        request = Request(self.upstream + self.path, data=body, method=self.command,
                          headers={"Content-Type": self.headers.get("Content-Type", "application/json"),
                                   "Accept": self.headers.get("Accept", "application/json")})
        try:
            with urlopen(request, timeout=180) as response:
                data = response.read(MAX_BODY + 1)
                if len(data) > MAX_BODY:
                    return self.send_json(502, {"error": {"message": "Upstream response too large"}})
                self.send_response(response.status)
                self.send_header("Content-Type", response.headers.get("Content-Type", "application/json"))
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.end_headers()
                self.wfile.write(data)
        except HTTPError as exc:
            data = exc.read(MAX_BODY)
            self.send_response(exc.code)
            self.send_header("Content-Type", exc.headers.get("Content-Type", "application/json"))
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(data)
        except (URLError, TimeoutError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            self.send_json(502, {"error": {"message": "Local model server unavailable: " + str(reason)[:200]}})

def lan_addresses():
    found = set()
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("192.168.4.1", 80))
        found.add(sock.getsockname()[0])
        sock.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127."):
                found.add(ip)
    except OSError:
        pass
    return sorted(found)

def main():
    parser = argparse.ArgumentParser(description="Spisal OS Termux AI Gateway")
    parser.add_argument("--upstream", default=os.environ.get("SPISAL_AI_UPSTREAM", "http://127.0.0.1:8000"))
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--token", default=os.environ.get("SPISAL_GATEWAY_TOKEN", ""))
    args = parser.parse_args()
    parsed = urlsplit(args.upstream)
    if parsed.scheme not in ("http", "https") or parsed.hostname not in ("127.0.0.1", "localhost", "::1"):
        parser.error("--upstream must point to a local server")
    Handler.upstream = args.upstream.rstrip("/")
    Handler.token = args.token
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print("\nSpisal OS AI Gateway running", flush=True)
    print("Local model API:", Handler.upstream, flush=True)
    print("Gateway port:", args.port, flush=True)
    for ip in lan_addresses():
        print("Phone LAN URL: http://" + ip + ":" + str(args.port) + "/v1", flush=True)
    print("Health: http://127.0.0.1:" + str(args.port) + "/health", flush=True)
    print("Stop with Ctrl+C\n", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping gateway...", flush=True)
    finally:
        server.server_close()

if __name__ == "__main__":
    main()
