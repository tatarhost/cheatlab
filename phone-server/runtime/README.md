# CHEATLAB Phone Runtime

This is the first native Node.js runtime layer for the Android/Termux host. It
serves the existing `public/` site and forwards same-origin API requests to the
real CHEATLAB production router (`worker/src/guard.js`) using local adapters:

- D1-compatible SQLite adapter backed by Node 24 `node:sqlite`;
- KV-compatible filesystem adapter under `phone-server/data/kv`;
- local persistent secrets generated on first start;
- optional OpenAI-compatible moderation endpoint.

## Setup in Termux

From the repository root:

```sh
cp phone-server/runtime/runtime.env.example phone-server/config/runtime.env
nano phone-server/config/runtime.env
node phone-server/migrate.mjs
node phone-server/runtime/server.mjs
```

The existing migration command must have applied all migrations before starting.
The website is served from `public/`; its API base is changed to same-origin at
request time, so the checked-in production API URL is not modified.

## Important current limits

This is not yet a complete replacement for the Worker. The native runtime
currently handles ordinary HTTP routes, SQLite, filesystem KV and static site
delivery. Chat WebSocket rooms and the Kaggle reverse WebSocket tunnel are
explicitly unavailable until their native socket adapters are implemented.
Email OTP requires `RESEND_API_KEY`; content writes that need AI moderation
fail closed unless a moderation provider is configured. Do not change DNS or
disable the old service until those modules, data import, HTTPS and external
reachability have all been tested.
