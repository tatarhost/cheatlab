# CHEATLAB Phone Server — migration milestone

This directory is the first migration step for running CHEATLAB on an Android/Termux host.

## What this milestone does

- Uses the existing numbered SQLite/D1 migrations from `worker/migrations/`.
- Creates a local SQLite database at `phone-server/data/cheatlab.sqlite3`.
- Applies migrations in filename order and records each applied migration.
- Uses a transaction per migration. If a migration fails, that migration is rolled back.
- Keeps the current `main` branch and public deployment unchanged; work happens on `phone-server-migration`.

## Termux prerequisites

Install Node.js 22 or newer:

```sh
pkg update -y
pkg install -y nodejs-lts git
node --version
```

Node must expose the built-in `node:sqlite` module.

## Apply the existing schema locally

From the repository root:

```sh
cd phone-server
npm run migrate
```

Or choose a database path:

```sh
CHEATLAB_DB_PATH="$HOME/cheatlab-data/cheatlab.sqlite3" npm run migrate
```

The migration runner is safe to re-run: already applied migration names are skipped.

## Important current limitations

This is not yet a complete replacement server. It only prepares the local database schema. The existing Worker also depends on Workers KV, Durable Objects, Workers AI, Cloudinary, environment secrets, and runtime-specific request behavior. These are not silently replaced by stubs.

Next stages:
1. Implement and test a local D1-compatible SQLite adapter and persistent file/blob store.
2. Run existing API handlers under Node without changing business logic.
3. Replace chat Durable Objects with a local WebSocket room service.
4. Port AI/provider integrations and scheduled tasks with explicit configuration.
5. Serve the existing `public/` frontend and run integration tests.
6. Test HTTPS reachability and Wi-Fi/SIM failover before changing domain DNS.

Do not change `cheatlab.fun` DNS or shut down the existing deployment until data is exported, imported, verified, and the phone server passes the full test suite.

Never commit database files, admin tokens, API keys, or other secrets.
