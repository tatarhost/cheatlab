/**
 * Reverse WebSocket bridge between the Cloudflare Worker and one Kaggle runtime.
 *
 * The Kaggle client dials in and holds a hibernatable server-side WebSocket.
 * HTTP requests are multiplexed over that connection by request id. Response
 * chunks are delivered straight into a ReadableStream; the first response
 * headers are the only thing the caller waits for.
 */
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function bytesFromBase64(value) {
  if (typeof value !== "string" || value.length > 256_000 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error("invalid base64 frame");
  }
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function safeHeaders(raw, streaming = false) {
  const headers = new Headers();
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const name of ["content-type", "x-request-id", "retry-after"]) {
      const value = raw[name] ?? raw[name.toLowerCase()];
      if (typeof value === "string" && value.length <= 1024 && !/[\r\n]/.test(value)) {
        headers.set(name, value);
      }
    }
  }
  headers.set("Cache-Control", streaming ? "no-cache, no-transform" : "no-store");
  headers.set("X-Accel-Buffering", "no");
  headers.set("X-Content-Type-Options", "nosniff");
  return headers;
}

function validPath(path) {
  if (typeof path !== "string" || path.length > 4096 || !path.startsWith("/")
      || path.startsWith("//") || path.includes("\\") || /[\r\n]/.test(path)) return false;
  const pathname = path.split("?", 1)[0];
  if (pathname.split("/").some((part) => part === "." || part === "..")) return false;
  return pathname.startsWith("/v1/")
    || ["/api/status", "/api/logs", "/api/control/restart", "/api/control/stop"].includes(pathname);
}

function asText(message) {
  if (typeof message === "string") return message;
  if (message instanceof ArrayBuffer) return decoder.decode(message);
  if (ArrayBuffer.isView(message)) return decoder.decode(message);
  return "";
}

export class KaggleTunnelDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    // In-flight requests exist only while their HTTP caller is connected. The
    // hibernatable Kaggle socket itself is restored by the runtime after wake.
    this.pending = new Map();
  }

  sockets() {
    try {
      return (this.state.getWebSockets("kaggle") || [])
        .filter((ws) => ws.readyState === undefined || ws.readyState === 1);
    } catch {
      return [];
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/connect" || url.pathname === "/api/kaggle-ai/tunnel/ws") {
      if (request.method !== "GET") return json({ error: "method not allowed" }, 405);
      if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
        return json({ error: "WebSocket upgrade required" }, 426);
      }
      return this.connect();
    }

    if (url.pathname === "/health" && request.method === "GET") {
      const sockets = this.sockets();
      return json({ online: sockets.length > 0, connections: sockets.length });
    }

    if (url.pathname === "/request" && request.method === "POST") {
      return this.forward(request);
    }

    return json({ error: "not found" }, 404);
  }

  connect() {
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    // One active Kaggle node per model gateway. Reconnects take ownership
    // immediately and fail requests still attached to the replaced process.
    for (const oldSocket of this.sockets()) {
      this.failSocket(oldSocket, 502, "Kaggle GPU node reconnected.");
      try { oldSocket.close(1012, "replaced by newer Kaggle connection"); } catch { /* closed */ }
    }

    this.state.acceptWebSocket(server, ["kaggle"]);
    server.serializeAttachment({ role: "kaggle", connectedAt: Date.now() });
    return new Response(null, { status: 101, webSocket: client });
  }

  async forward(request) {
    let payload;
    try {
      const raw = await request.arrayBuffer();
      if (raw.byteLength > 24_000_000) return json({ error: "request too large for WebSocket transport" }, 413);
      payload = raw.byteLength ? JSON.parse(decoder.decode(raw)) : {};
    } catch {
      return json({ error: "invalid tunnel request" }, 400);
    }

    const method = String(payload.method || "").toUpperCase();
    const path = payload.path;
    const bodyB64 = typeof payload.body_b64 === "string" ? payload.body_b64 : "";
    if (!["GET", "POST", "DELETE"].includes(method) || !validPath(path) || bodyB64.length > 22_500_000) {
      return json({ error: "invalid tunnel request" }, 400);
    }

    const socket = this.sockets().at(-1);
    if (!socket) return json({ error: "Kaggle GPU node offline" }, 503);

    const id = crypto.randomUUID();
    let resolveStarted;
    const startedPromise = new Promise((resolve) => { resolveStarted = resolve; });
    const pending = {
      id,
      socket,
      started: false,
      controller: null,
      resolveStarted,
      stream: null,
      abortSignal: request.signal,
      abortListener: null,
    };
    this.pending.set(id, pending);

    const cleanupPending = () => {
      if (pending.abortSignal && pending.abortListener) {
        pending.abortSignal.removeEventListener("abort", pending.abortListener);
      }
    };
    const stream = new ReadableStream({
      start: (controller) => { pending.controller = controller; },
      cancel: () => {
        if (!this.pending.has(id)) return;
        cleanupPending();
        this.pending.delete(id);
        try { socket.send(JSON.stringify({ type: "cancel", id })); } catch { /* socket closed */ }
      },
    });
    pending.stream = stream;

    const headers = {};
    if (payload.headers && typeof payload.headers === "object" && !Array.isArray(payload.headers)) {
      for (const name of ["accept", "content-type", "authorization", "x-admin-token"]) {
        const value = payload.headers[name] ?? payload.headers[name.toLowerCase()];
        if (typeof value === "string" && value.length <= 4096 && !/[\r\n]/.test(value)) {
          headers[name] = value;
        }
      }
    }

    try {
      socket.send(JSON.stringify({
        type: "req",
        id,
        method,
        path,
        headers,
        body_b64: bodyB64,
      }));
    } catch {
      this.pending.delete(id);
      this.finishBeforeStart(pending, 503, "Kaggle GPU node offline");
    }

    if (request.signal) {
      pending.abortListener = () => {
        if (!this.pending.has(id)) return;
        try { socket.send(JSON.stringify({ type: "cancel", id })); } catch { /* socket closed */ }
        this.finishBeforeStart(pending, 499, "HTTP caller disconnected.");
      };
      if (request.signal.aborted) pending.abortListener();
      else request.signal.addEventListener("abort", pending.abortListener, { once: true });
    }

    // Intentionally no first-token timer. Prefill on a large GPU model can take
    // 60-180 seconds; the request remains live while its HTTP caller stays open.
    const first = await startedPromise;
    return new Response(stream, {
      status: first.status,
      headers: first.headers,
    });
  }

  finishBeforeStart(pending, status, message) {
    if (pending.abortSignal && pending.abortListener) {
      pending.abortSignal.removeEventListener("abort", pending.abortListener);
    }
    if (pending.started) {
      try { pending.controller?.error(new Error(message)); } catch { /* stream closed */ }
      this.pending.delete(pending.id);
      return;
    }
    pending.started = true;
    const body = encoder.encode(JSON.stringify({ error: message }));
    try {
      pending.controller?.enqueue(body);
      pending.controller?.close();
    } catch { /* stream already canceled */ }
    pending.resolveStarted({
      status,
      headers: new Headers({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      }),
    });
    this.pending.delete(pending.id);
  }

  async webSocketMessage(ws, message) {
    const attachment = ws.deserializeAttachment?.();
    if (attachment?.role !== "kaggle") return;

    const raw = asText(message);
    if (!raw || raw.length > 1_000_000) return;
    let frame;
    try { frame = JSON.parse(raw); } catch { return; }
    if (!frame || typeof frame !== "object") return;

    if (frame.type === "ping") {
      try { ws.send(JSON.stringify({ type: "pong", at: Date.now() })); } catch { /* closed */ }
      return;
    }
    if (typeof frame.id !== "string") return;
    const pending = this.pending.get(frame.id);
    if (!pending || pending.socket !== ws) return;

    if (frame.type === "res_start") {
      if (pending.started) return;
      const status = Number(frame.status);
      if (!Number.isInteger(status) || status < 200 || status > 599) {
        this.finishBeforeStart(pending, 502, "Kaggle returned an invalid HTTP status.");
        return;
      }
      pending.started = true;
      const contentType = String(frame.headers?.["content-type"] || "").toLowerCase();
      pending.resolveStarted({ status, headers: safeHeaders(frame.headers, contentType.includes("text/event-stream")) });
      return;
    }

    if (frame.type === "res_chunk") {
      if (!pending.started) {
        this.finishBeforeStart(pending, 502, "Kaggle sent response data before res_start.");
        return;
      }
      try {
        pending.controller.enqueue(bytesFromBase64(frame.data_b64));
      } catch {
        this.failSocket(ws, 502, "Invalid response chunk from Kaggle.");
      }
      return;
    }

    if (frame.type === "res_end") {
      if (!pending.started) {
        this.finishBeforeStart(pending, 502, "Kaggle ended the response before sending res_start.");
        return;
      }
      try { pending.controller?.close(); } catch { /* stream closed */ }
      if (pending.abortSignal && pending.abortListener) {
        pending.abortSignal.removeEventListener("abort", pending.abortListener);
      }
      this.pending.delete(frame.id);
      return;
    }

    if (frame.type === "res_error") {
      const status = Number(frame.status);
      const error = typeof frame.error === "string" ? frame.error.slice(0, 1000) : "Kaggle request failed.";
      this.finishBeforeStart(pending, Number.isInteger(status) && status >= 400 && status <= 599 ? status : 502, error);
    }
  }

  failSocket(socket, status, message) {
    for (const pending of this.pending.values()) {
      if (pending.socket === socket) this.finishBeforeStart(pending, status, message);
    }
  }

  async webSocketClose(ws) {
    this.failSocket(ws, 502, "Kaggle GPU node disconnected.");
    try { ws.close(1000, "connection closed"); } catch { /* already closed */ }
  }

  async webSocketError(ws) {
    this.failSocket(ws, 502, "Kaggle GPU node connection failed.");
  }
}
