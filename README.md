# BPhone

BPhone is a modular Minecraft phone platform for Eaglercraft, modded Java clients, and Paper servers.

## Current implementation

- Standalone Node.js/TypeScript backend
- SQLite for local development/tests and Supabase PostgreSQL support for hosted deployments
- Account registration, login, refresh, logout, recovery, and revocation
- Supabase website sign-in with GitHub OAuth and verified-email linking; phone clients retain BPhone auth
- Scoped server credential registration and heartbeat authentication
- Short-lived Minecraft identity linking between Paper servers and authenticated clients
- Paper `/bphone link` command and NeoForge identity-link screen
- Account, server, and Minecraft identity audit events without credentials or passwords
- Developer-owned declarative apps with text/navigation/BPhone actions, install-time permissions, NeoForge and Eaglercraft runtimes, marketplace catalogue, and BPhone Studio
- Public aggregate Paper server info, with optional LuckPerms, Vault, and PlaceholderAPI integration
- Authenticated audio/video offer-answer and ICE signaling with client feature negotiation
- Eaglercraft peer-to-peer WebRTC audio/video calling; network traversal requires operator-configured ICE infrastructure
- Helmet, CORS, input validation, bcrypt password hashing, JWT access tokens, and rate limiting
- HTTP API tests
- Render Free deployment blueprint and PostgreSQL migration/import commands

The Java SDK and Paper plugin are implemented as a Maven multi-module build. The Eaglercraft client add-on is a separate browser-native module that mounts inside the game page; it does not rely on desktop Java libraries or patch the Eaglercraft client itself.

## Quick start

```powershell
Copy-Item .env.example .env
npm install
npm run dev
```

Health endpoint: `GET http://localhost:3000/api/health`

## Minecraft identity linking

Register and activate the Paper server, set the account access token in the NeoForge client config, then run `/bphone link` in-game. Paste the private, 10-minute code into the BPhone screen and select **Link account**. The server credential remains in the Paper plugin config and is never sent to the client.

## Commands

- `npm run dev` — backend development server
- `npm run build` — TypeScript build
- `npm start` — run built server
- `npm test` — run backend tests
- `npm run db:migrate` — apply the PostgreSQL schema using `DATABASE_URL_UNPOOLED` (direct Supabase connection)
- `npm run db:import-sqlite` — import a backed-up local SQLite database into an empty PostgreSQL database
- `npm run java:build` — build the Java SDK and Paper plugin
- `npm run java:test` — run Java SDK tests
- `npm run mod:build` — build the NeoForge 1.21.4 client mod
- Eaglercraft add-on setup — see [clients/eaglercraft](clients/eaglercraft/README.md)
- BPhone Studio — open `http://localhost:3000/studio` while the backend is running
- Vercel Studio deployment — see [studio/README.md](studio/README.md)
- Website auth and server custom-app setup — see [documentation/website-auth-and-custom-apps.md](documentation/website-auth-and-custom-apps.md)
- Paper info commands — `/bphone info` and `/bphone player <name>` (operator permission)
- Supabase and Render setup — see [documentation/database-migration-strategy.md](documentation/database-migration-strategy.md)

## Project layout

- `backend/src` — API implementation
- `backend/tests` — backend tests
- `java/sdk/` — shared Java HTTP SDK
- `java/minecraft-plugin/` — Paper server integration
- `java/neoforge-mod/` — NeoForge client mod
- `clients/eaglercraft/` — browser-native Eaglercraft add-on
- `studio/` — visual application editor
