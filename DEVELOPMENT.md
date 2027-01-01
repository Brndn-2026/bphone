# Development

## Prerequisites

- Node.js 24 or newer
- npm
- Java 21 or newer when implementing the Paper plugin (not required for the current backend)

## Setup

```bash
npm install
copy .env.example .env
npm run dev
```

Set `JWT_SECRET` to a cryptographically random value outside development. Do not commit `.env` or database files.

## Testing

```bash
npm test
npm run build
```

Java SDK and Paper plugin:

```bash
npm run java:test
npm run java:build
```

The output is `java/minecraft-plugin/target/bphone-paper-plugin-0.1.0-SNAPSHOT.jar`.

Build the NeoForge mod:

```powershell
npm run mod:build
```

The mod artifact is written under `java/neoforge-mod/build/libs/`.

Eaglercraft is browser-based and does not load desktop Java mod JARs. Its BPhone integration is under `clients/eaglercraft`; include the module script and stylesheet in a client build that permits custom extensions. Configure backend CORS for that exact client origin before testing cross-origin requests.

Manual Eaglercraft testing must include native client capability detection and transport fallback. Standard Java desktop libraries must not be assumed.
