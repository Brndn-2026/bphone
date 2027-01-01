# Backend API

## Health

`GET /api/health`

## Accounts

- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/refresh`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `POST /api/auth/recovery/request`
- `POST /api/auth/recovery/reset`

Account endpoints return JSON. Protected endpoints require `Authorization: Bearer <access-token>`.
Phone clients continue using BPhone account tokens. The Studio website uses Supabase Auth; its access token is accepted by protected APIs after the Supabase identity is linked to a BPhone profile.

Website-only routes:

- `GET /api/auth/web/config` — public Supabase URL and anon/publishable key (or `enabled: false`)
- `POST /api/auth/web/bootstrap` — verified Supabase session links by verified email or creates a BPhone profile using `{ "username": "player" }`
- `GET /api/auth/web/me` and `PUT /api/auth/web/profile` — read/update the linked profile
- `PUT /api/auth/web/phone-password` with `{ "password": "<12+ characters>" }` — set the separate password used by phone clients

The website's Supabase access token must be verified by the backend. Set `SUPABASE_URL` and `SUPABASE_ANON_KEY`; never expose a service-role key. GitHub sign-in must also be enabled in the Supabase Auth provider settings.

## Server registration

- `POST /api/servers/register`
- `POST /api/servers/:serverId/activate`
- `POST /api/servers/:serverId/heartbeat`
- `GET /api/servers` — public active server list with aggregate game status
- `GET /api/servers/:serverId/info` — public MOTD, version, player counts, and world names
- `GET /api/servers/mine` — authenticated account's registered servers
- `PUT /api/servers/:serverId/app-policy` with `{ "allowCustomAppInstalls": true, "allowCustomAppPublishing": true }` — change app policy for an owned server
- `POST /api/servers/:serverId/info` — publish validated aggregate status using the server credential
- `POST /api/servers/:serverId/identity-challenges` with `{ "minecraftUuid": "<uuid>", "minecraftName": "<name>" }`

Server registration requires an account token. Server activation, heartbeat, and identity challenge creation require `X-BPhone-Server-Credential`. A challenge can only be created for the server identified by that credential; it expires after 10 minutes and can be claimed once.

## Minecraft identities

Every identity endpoint below requires an account bearer token:

- `GET /api/identities` — list the authenticated account's linked Minecraft identities
- `POST /api/identities/claim` with `{ "challenge": "<server-issued code>" }` — claim a link code created in-game by `/bphone link`
- `DELETE /api/identities/:identityId` — unlink an identity owned by the authenticated account

Link and unlink operations are recorded in the audit log. A Minecraft UUID can only be linked to one account for a given server.

## Audit events

The backend records account registration, successful login, session creation/revocation, password recovery/reset, server registration/activation/heartbeat, and Minecraft identity challenge/link/unlink events in `audit_log`. Passwords, access tokens, refresh tokens, and server credentials are not stored in audit metadata.

## Eaglercraft client

The browser add-on uses `GET /api/health`, `POST /api/auth/login`, `GET /api/auth/me`, and `POST /api/auth/logout`. When the client and backend use different origins, configure `CORS_ORIGIN` to the exact Eaglercraft page origin. The browser client does not persist access tokens or send cookies.

## Contacts and direct messages

Every endpoint below requires an account bearer token:

- `GET /api/contacts` — contact list and pending requests
- `POST /api/contacts` with `{ "username": "player" }` — send a contact request; reciprocal requests accept one another
- `POST /api/contacts/:contactId/accept` — accept an incoming request
- `DELETE /api/contacts/:contactId` — remove a contact/request and revoke the relationship in both directions
- `GET /api/messages/conversations` — conversation summaries for accepted contacts
- `GET /api/messages/:contactAccountId` — latest 100 messages; viewing marks received messages delivered
- `POST /api/messages/:contactAccountId` with `{ "content": "Hello" }` — send 1–2000 characters to an accepted contact

Contact requests are limited to 10 per minute per client IP and message sends to 60 per minute per client IP.

## App marketplace and Studio

- `GET /api/apps?serverId=<uuid>` — catalogue approved for an active server with app installs enabled; without `serverId`, only legacy global apps are listed
- `GET /api/apps/installed?serverId=<uuid>` — authenticated account's installed apps for that server; requires a linked Minecraft identity on the server
- `POST /api/apps/:appId/install` with `{ "serverId": "<uuid>", "permissions": ["profile.read"] }` — install an app and save only the player's explicitly approved subset of requested permissions; requires a linked Minecraft identity on that server
- `DELETE /api/apps/:appId/install` — remove an app
- `POST /api/apps/:appId/actions` — run one of the app's declared typed actions; the backend checks app installation, manifest declaration, granted permission, server policy, and linked identity where applicable
- `GET /api/apps/mine` — developer's drafts and published apps
- `POST /api/apps` — create a draft
- `PUT /api/apps/:appId` — update an owned app and return it to draft status
- `POST /api/apps/:appId/publish` with `{ "serverId": "<uuid>" }` — publish an owned draft to an active server that allows developer publishing
- `POST /api/apps/generate` with `{ "prompt": "Describe the app" }` and `X-GitHub-Copilot-Token: <user OAuth token>` — generate a validated v2 draft; requires an authenticated BPhone account and is limited to 10 requests per account per 15 minutes. The draft is returned to the caller but is not saved until `POST /api/apps` is called.

Manifest schema version 1 (one text page) remains supported. Version 2 supports up to 12 pages, text blocks, and typed buttons for page navigation, BPhone profile, public server information, accepted contacts, and BPhone conversations. The manifest declares the exact permissions needed by its buttons: `profile.read`, `server.info.read`, `contacts.read`, `messages.read`, and `messages.send`. V2 apps are declarative data only; JavaScript, HTML, and arbitrary code are rejected.

The app action endpoint accepts `profile`, `server-info` with a `serverId`, `contacts`, `conversations`, `conversation` with `contactAccountId`, and `send-message` with `contactAccountId` and `content`. Each operation requires an installed app and its corresponding install-time grant; message sends still require an accepted contact and are rate limited. Uninstalling removes the grants.

The NeoForge mod and Eaglercraft browser add-on render installed v1 and v2 apps. Both ask the player to approve the app's requested permissions before installation. The Paper plugin is the server-info bridge: its existing heartbeat publishes server status used by the app action. The browser add-on accepts a server ID through its `serverId` option, `data-server-id` attribute, `window.BPHONE_SERVER_ID`, or the Apps screen.

The browser-based BPhone Studio is served from `/studio` or can be deployed separately as a static site. It uses Supabase Auth email/password and GitHub sign-in, links existing phone accounts by verified email, manages profiles/servers/apps, and creates v2 text/action blocks with a live preview. Published apps remain server-targeted.

Studio Copilot generation uses the GitHub OAuth provider token for the signed-in user. Configure GitHub as a Supabase Auth provider. Users signing in with email/password can link GitHub from the Studio editor; enable **Manual identity linking** in Supabase Auth for that flow. Each user needs GitHub Copilot access. The provider token is kept in browser session storage, sent only with generation requests, and used by an isolated Copilot SDK session with no tools. The backend deletes the per-request temporary Copilot runtime data after generation, validates generated app data against the v2 manifest contract, and does not save the draft automatically. Deploy the backend on Node.js 22.12 or later and serve Studio/API over HTTPS.

The Paper plugin reports player counts, server version, MOTD, and world names on its heartbeat cycle. It also exposes `/bphone info` and `/bphone player <name>`; LuckPerms permissions flow through Bukkit's permission API, while Vault economy and PlaceholderAPI expansions are used when those optional plugins are installed.

## Client capabilities and call signaling

- `POST /api/capabilities` — register a client's ID, type, version, and supported feature identifiers
- `POST /api/capabilities/negotiate` with `{ "clientId": "...", "peerAccountId": "<account-id>" }` — intersect the caller's features with the linked contact's registered clients
- `GET /api/calls` — list the authenticated account's ringing or accepted calls
- `POST /api/calls` with recipient, `clientId`, `callType`, and `offerSdp` — start an audio/video call with an accepted contact when both sides advertise the required features
- `POST /api/calls/:callId/answer` — accept with client ID and answer SDP, or decline
- `POST` / `GET /api/calls/:callId/candidates` — send and poll ICE candidates using the numeric `after` cursor
- `POST /api/calls/:callId/end` — end an active call

Signaling is authenticated and contact-scoped. The backend does not relay audio/video; clients must provide a compatible media transport and advertise `calls.signaling.v1` plus `calls.audio` or `calls.video`.
