# Supabase PostgreSQL deployment

## Database layout

Use Supabase Free PostgreSQL for hosted data and keep SQLite for local development and tests. The backend selects PostgreSQL when `DATABASE_URL` is set; production startup refuses to fall back to SQLite. Phone clients continue to use BPhone authentication; the Studio website uses Supabase Auth and links verified identities to BPhone profiles.

The asynchronous storage interface is implemented in `backend/src/storage.ts`. Services run against the same interface in both environments. PostgreSQL schema setup is a separate, forward-only migration in `backend/migrations/001_initial.sql`; it is not run automatically by API startup.

## Free-tier storage choices

The Supabase Free database limit is 500 MB. The PostgreSQL schema uses native `UUID` identifiers and `TIMESTAMPTZ` values rather than storing those values as longer text, and omits the duplicate session-token index already covered by its unique constraint. It keeps only indexes used by current lookups and relationships. JSON payloads stay compact JSON text because the app does not query inside them.

No user data is automatically deleted. This means messages, audit history, and call records continue to consume storage; the database limit includes indexes as well as row data. Supabase Free does not provide downloadable database backups, so keep the original SQLite file and a separate backup before cutover. Monitor database size in Supabase; do not enable paid compute or storage if the goal is to remain at $0.

## Configure and deploy

1. Create a Supabase PostgreSQL project and a Render Free Web Service from this repository's `render.yaml`.
2. In Render, set `DATABASE_URL` to Supabase's **Supavisor session-pooler** URL for runtime traffic. The session pooler is suitable for a persistent Node service on IPv4. Set `DATABASE_POOL_MAX` to `5`; do not expose this URL to browser clients.
3. Locally, set `DATABASE_URL_UNPOOLED` to Supabase's **direct** connection URL for migrations and import. Keep both URLs and the database password out of Git.
4. Run `npm run db:migrate` once against the new, empty Supabase database.
5. If importing existing local data, stop writes, copy the SQLite file to a backup, set `DATABASE_PATH` to the source file, and run `npm run db:import-sqlite`. The importer opens SQLite read-only, requires every destination table to be empty, copies in foreign-key order inside a PostgreSQL transaction, adjusts the ICE-signal sequence, and verifies row counts. It does not modify or remove the source file.
6. Add the runtime `DATABASE_URL` and a strong `JWT_SECRET` to Render's environment settings, then deploy. Production startup verifies that the migration has run.

The Render blueprint sets the API service to the free plan, builds with `npm ci --include=dev && npm run build` so TypeScript and its type definitions are available even when `NODE_ENV=production`, and starts with `npm start`. Run schema changes manually with the direct URL; migrations are deliberately not run on every deploy or app startup.

Deploy the Studio website separately by setting the Vercel project root directory to `studio` and configuring `BPHONE_API_URL` to the Render API origin. Follow [studio/README.md](../studio/README.md) for the Vercel, CORS, and Supabase redirect settings.

## Local development and tests

Without `DATABASE_URL`, `npm run dev` continues to use `DATABASE_PATH` (default `./data/bphone.db`). Backend tests use in-memory SQLite and do not require Supabase credentials. Configure `DATABASE_URL` only when intentionally testing against a PostgreSQL project.

## Remaining cutover verification

The repository includes the PostgreSQL adapter, schema migration, and a read-only SQLite importer. A live Supabase migration and Render deployment still require the owner's project, credentials, and deployment settings; those cloud steps have not been performed from this workspace.
