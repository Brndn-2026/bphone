# BPhone

BPhone is a modular Minecraft phone platform for Eaglercraft, modded Java clients, and Paper servers.

## Current implementation

- Standalone Node.js/TypeScript backend
- SQLite development database with migration-ready schema
- Account registration, login, refresh, logout, recovery, and revocation
- Scoped server credential registration and heartbeat authentication
- Helmet, CORS, input validation, bcrypt password hashing, JWT access tokens, and rate limiting
- HTTP API tests

The Java SDK and first Paper plugin are implemented as a Maven multi-module build. They integrate through the authenticated HTTP API. Additional Eaglercraft and modded-client capabilities remain in progress.

## Quick start

```bash
copy .env.example .env
npm install
npm run dev
```

Health endpoint: `GET http://localhost:3000/api/health`

## Commands

- `npm run dev` — backend development server
- `npm run build` — TypeScript build
- `npm start` — run built server
- `npm test` — run backend tests
- `npm run java:build` — build the Java SDK and Paper plugin
- `npm run java:test` — run Java SDK tests
- `npm run mod:build` — build the NeoForge 1.21.4 client mod

## Project layout

- `backend/src` — API implementation
- `backend/tests` — backend tests
- `sdk/` — planned shared client SDK
- `minecraft-plugin/` — planned Paper plugin
- `clients/` — planned Eaglercraft and Java client adapters
- `studio/` — planned visual application editor
