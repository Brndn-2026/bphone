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

## Server registration

- `POST /api/servers/register`
- `POST /api/servers/:serverId/activate`
- `POST /api/servers/:serverId/heartbeat`

Server registration requires an account token. Server activation and heartbeat require `X-BPhone-Server-Credential`.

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
