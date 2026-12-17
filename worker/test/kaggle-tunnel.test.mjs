import { KaggleTunnelDO } from "../src/kaggle_tunnel.js";

let passed = 0;
let failed = 0;
const errors = [];
function check(name, ok, detail = "") {
  if (ok) passed++;
  else {
    failed++;
    errors.push(name + (detail ? " — " + detail : ""));
  }
}
function b64(value) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(value)));
}

const state = {
  sockets: [],
  acceptWebSocket(socket) { this.sockets.push(socket); },
  getWebSockets(tag) {
    return this.sockets.filter((socket) => socket.readyState === 1
      && (!tag || socket.deserializeAttachment()?.role === tag));
  },
};
const tunnel = new KaggleTunnelDO(state, {});

const offline = await tunnel.fetch(new Request("https://tunnel.test/health"));
const offlineState = await offline.json();
check("DO health reports offline before Kaggle connects", offline.status === 200 && offlineState.online === false);

const noNode = await tunnel.fetch(new Request("https://tunnel.test/request", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ method: "GET", path: "/v1/models", headers: {}, body_b64: "" }),
}));
const noNodeBody = await noNode.json();
check("HTTP proxy returns useful 503 while Kaggle is offline",
  noNode.status === 503 && noNodeBody.error === "Kaggle GPU node offline");

let lastSocket;
const socket = {
  readyState: 1,
  sent: [],
  attachment: { role: "kaggle" },
  serializeAttachment(value) { this.attachment = value; },
  deserializeAttachment() { return this.attachment; },
  send(raw) {
    const frame = JSON.parse(raw);
    this.sent.push(frame);
    if (frame.type === "req") {
      queueMicrotask(async () => {
        await tunnel.webSocketMessage(this, JSON.stringify({
          type: "res_start",
          id: frame.id,
          status: 200,
          headers: {
            "content-type": "text/event-stream; charset=utf-8",
            "content-encoding": "gzip",
            "content-length": "999",
            "transfer-encoding": "chunked",
          },
        }));
        await tunnel.webSocketMessage(this, JSON.stringify({
          type: "res_chunk",
          id: frame.id,
          data_b64: b64("data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\n"),
        }));
        await tunnel.webSocketMessage(this, JSON.stringify({
          type: "res_chunk",
          id: frame.id,
          data_b64: b64("data: [DONE]\n\n"),
        }));
        await tunnel.webSocketMessage(this, JSON.stringify({ type: "res_end", id: frame.id }));
      });
    }
  },
  close() { this.readyState = 3; },
};
lastSocket = socket;
state.acceptWebSocket(socket, ["kaggle"]);

const online = await tunnel.fetch(new Request("https://tunnel.test/health"));
const onlineState = await online.json();
check("DO sees the accepted Kaggle socket", onlineState.online === true && onlineState.connections === 1);

const response = await tunnel.fetch(new Request("https://tunnel.test/request", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    method: "POST",
    path: "/v1/chat/completions?stream=true",
    headers: {
      "accept": "text/event-stream",
      "content-type": "application/json",
      "authorization": "Bearer local-api-key",
      "cookie": "must-not-forward",
    },
    body_b64: b64("{\"model\":\"test\",\"stream\":true}"),
  }),
}));
const reqFrame = socket.sent.find((item) => item.type === "req");
check("DO emits the documented req frame with an id",
  !!reqFrame?.id && reqFrame.method === "POST" && reqFrame.path === "/v1/chat/completions?stream=true");
check("DO forwards only explicit local API headers",
  reqFrame?.headers?.authorization === "Bearer local-api-key" && !("cookie" in (reqFrame?.headers || {})));
check("DO carries the request body as base64",
  reqFrame?.body_b64 === b64("{\"model\":\"test\",\"stream\":true}"));
check("SSE headers are preserved but hop-by-hop and length headers are removed",
  response.status === 200
    && (response.headers.get("content-type") || "").includes("text/event-stream")
    && !response.headers.has("content-encoding")
    && !response.headers.has("content-length")
    && !response.headers.has("transfer-encoding"));
check("SSE response disables cache and proxy buffering",
  (response.headers.get("cache-control") || "").includes("no-cache")
    && response.headers.get("x-accel-buffering") === "no");
const reader = response.body.getReader();
const chunks = [];
while (true) {
  const item = await reader.read();
  if (item.done) break;
  chunks.push(new TextDecoder().decode(item.value));
}
const streamText = chunks.join("");
check("SSE chunks arrive on the readable stream without buffering to JSON",
  streamText.includes("content\":\"hi") && streamText.includes("[DONE]"));

await tunnel.webSocketMessage(lastSocket, JSON.stringify({ type: "ping" }));
check("application ping receives pong",
  socket.sent.some((item) => item.type === "pong"));

const badPath = await tunnel.fetch(new Request("https://tunnel.test/request", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ method: "GET", path: "/admin/../secrets", headers: {}, body_b64: "" }),
}));
check("DO rejects paths outside the model and admin allowlist", badPath.status === 400);

const cancelledSocket = {
  readyState: 1,
  sent: [],
  attachment: { role: "kaggle" },
  deserializeAttachment() { return this.attachment; },
  send(raw) { this.sent.push(JSON.parse(raw)); },
  close() { this.readyState = 3; },
};
state.sockets = [cancelledSocket];
const pendingPromise = tunnel.fetch(new Request("https://tunnel.test/request", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ method: "GET", path: "/v1/models", headers: {}, body_b64: "" }),
}));
let pendingFrame = cancelledSocket.sent.find((item) => item.type === "req");
for (let attempt = 0; !pendingFrame && attempt < 12; attempt++) {
  await Promise.resolve();
  pendingFrame = cancelledSocket.sent.find((item) => item.type === "req");
}
const pendingId = pendingFrame?.id;
await tunnel.webSocketClose(cancelledSocket);
const closedResponse = await pendingPromise;
check("socket disconnect settles pending first-byte wait with 502",
  !!pendingId && closedResponse.status === 502);

console.log("Kaggle tunnel DO: " + passed + " passed, " + failed + " failed");
for (const error of errors) console.error(" - " + error);
if (failed) process.exitCode = 1;
