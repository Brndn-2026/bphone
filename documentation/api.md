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
