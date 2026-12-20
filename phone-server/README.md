# CHEATLAB phone runtime

The phone migration is staged separately from the live Worker. The SQLite
migration runner imports all current SQL migrations into a local database. The
native Node.js runtime then serves the existing `public/` site and forwards
ordinary HTTP API routes to the existing CHEATLAB router with local SQLite and
filesystem-KV adapters.

## Termux setup

From the repository root:

```sh
cd phone-server
mkdir -p config
cp runtime/runtime.env.example config/runtime.env
nano config/runtime.env
npm run check
npm run migrate
npm start
```

The native runtime listens on port 8788 by default so it can be tested beside the older 8787 prototype. Open `http://127.0.0.1:8788` on
the phone to verify the site. `npm start` serves both the static site and the
same-origin API; it does not use Wrangler or install `workerd`.

## Required private settings

- `RESEND_API_KEY`: required for email verification codes during registration
  and login.
- `MODERATION_API_URL`, `MODERATION_API_KEY`, `MODERATION_MODEL`: an
  OpenAI-compatible moderation provider. Without it, guarded content writes
  remain fail-closed.
- Generated local secrets are saved in `config/runtime-secrets.json` with
  restrictive file permissions. Back up this file securely with the database.

## Not a production cutover yet

The current native runtime has HTTP routing, static delivery, SQLite, and local
file storage. Native WebSocket adapters for live chat and the Kaggle reverse
tunnel are not yet connected. Existing Cloudflare data has not been imported,
and external HTTPS/inbound connectivity has not been verified. Do not change
`cheatlab.fun` DNS, disable the old Worker, or delete the existing service
until these remaining items are implemented and tested.
