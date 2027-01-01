# Progress

## Implemented

- Monorepo foundation and TypeScript build
- SQLite database and initial schema
- Account registration, login, logout, refresh, recovery
- Password hashing and session revocation
- Server registration and credential authentication
- Health endpoint
- Backend security middleware
- Automated authentication/API tests
- Portable JDK 21 Maven workspace
- Shared Java SDK with HTTP client and tests
- Paper plugin skeleton with asynchronous heartbeat and server registration
- Portable Maven 3.9.11 package using the repository JDK 21
- Shaded Paper plugin JAR packaging
- Server credential binding to registered server IDs
- Browser-native Eaglercraft add-on with backend health, account sign-in, profile, and sign-out
- Cross-origin browser health-check smoke test and fetch binding regression test
- Contact requests, accepted relationships, direct messages, delivery status, and Eaglercraft BMessages screens
- Server-issued, expiring, single-use Minecraft identity linking with account-owned unlinking and audit records
- Paper `/bphone link` command and NeoForge client claim UI for linking identities securely
- Account lifecycle and Paper server audit events, including identity changes
- Supabase PostgreSQL async adapter, compact native UUID/TIMESTAMPTZ schema, explicit migrations, and SQLite-to-PostgreSQL import with row-count verification
- Supabase Auth for the Studio website with GitHub OAuth, verified-email profile linking, and a separate phone-client password
- Website profile/server management and per-server custom-app publishing/install policies enforced by the API
- Render Free deployment blueprint and production startup guard requiring PostgreSQL
- Authenticated app-draft/publish and install/uninstall APIs with a public marketplace catalog
- BPhone Studio browser editor for safe declarative app manifests
- NeoForge client marketplace browser with app install and removal
- Paper server-information API and `/bphone info`/`player` commands, with optional LuckPerms, Vault, and PlaceholderAPI support
- Authenticated call offer/answer and ICE signaling APIs with client capability negotiation (media transport remains client-owned)
- Eaglercraft audio/video call controls and peer-to-peer WebRTC media using the authenticated signaling APIs

## Next

- Provision Supabase/Render, apply the schema, and verify a live cutover using the owner's credentials
- Configure Supabase Auth email settings, GitHub OAuth credentials, and deployed Studio redirect URLs
- Add WebRTC media and call controls to the NeoForge client
