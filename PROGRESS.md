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

## Next

- Resolve PostgreSQL/MySQL production database migration strategy
- Add account and server audit events
- Implement Minecraft identity linking
- Implement calls, signaling, and supported-client capability negotiation
- Expand Paper plugin with LuckPerms, Vault, placeholders, and game information APIs
- Implement applications and marketplace
- Implement BPhone Studio
