# BPhone Architecture

The initial backend is a modular HTTP service with SQLite persistence. SQLite is suitable for local development and small deployments; production deployments may replace the database layer while retaining the service boundary.

## Security boundaries

- Minecraft servers receive random server credentials, never account passwords.
- Account sessions use short-lived JWT access tokens and hashed refresh tokens.
- Server credentials are stored only as SHA-256 hashes.
- Privileged actions require account or server authentication and server-side authorization.
- Third-party application server execution is intentionally not implemented until an isolated sandbox runtime exists.

## Components

- `backend/src/routes` — HTTP contracts
- `backend/src/services` — account and server domain logic
- `backend/src/middleware` — account and server authentication
- `backend/src/database.ts` — SQLite schema and migrations

## Future adapters

The Paper plugin and Java clients communicate with the backend asynchronously. The shared SDK will provide capability detection and platform adapters, while keeping authorization decisions in the backend.
