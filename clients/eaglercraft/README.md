# BPhone Eaglercraft client add-on

This is a browser-native add-on for Eaglercraft pages. It is not a Forge or NeoForge JAR: Eaglercraft runs in a browser and does not load desktop Java mods. The add-on mounts a small native DOM overlay in the same game page and communicates with BPhone using browser `fetch`.

## What works

- In-page phone launcher and responsive panel
- Backend health display
- Account sign-in, profile display, and sign-out
- Contact requests, acceptance/removal, conversations, direct messages, and delivery status
- BPhone app catalog, permission-approved installs, v1/v2 app rendering, page navigation, and profile/server/contacts/messages actions
- Contact-scoped audio/video calls using browser WebRTC, authenticated offer/answer signaling, ICE candidate polling, and capability negotiation
- Conversation refresh while its screen is open
- Password fields are cleared after sign-in; access tokens remain in memory only
- No external browser, third-party runtime, or executable app code; app action permissions are approved at install and checked by the backend

Calls require a secure browser context and microphone/camera permission. The client does not bundle third-party STUN/TURN endpoints; configure `window.BPHONE_ICE_SERVERS` with infrastructure you control if calls must traverse NATs. Without reachable ICE candidates, calls may only work on directly connected networks. Media is peer-to-peer and is not relayed or recorded by the BPhone backend.

The browser advertises audio/video capability only when WebRTC and media capture APIs exist, and call invitations still require mutual BPhone contacts. An installed plugin/client may support signaling without advertising media capability.

## Include it in an Eaglercraft client build

Serve this directory from the same origin as your client build. Add the stylesheet and module script to the client page template (or the supported custom-client extension point):

```html
<link rel="stylesheet" href="/bphone/bphone.css">
<script type="module" src="/bphone/bphone-eagler.js"
        data-backend-url="https://your-bphone-host.example"
        data-server-id="your-bphone-server-uuid"></script>
```

For local development, set `data-backend-url` to `http://localhost:3000`. If the BPhone API is hosted on another origin, configure its `CORS_ORIGIN` to allow the exact Eaglercraft client origin. Do not put an account password or server credential in the page markup.

The server ID can also be passed as `serverId` to `installBPhone`, set as `window.BPHONE_SERVER_ID`, or entered in the Apps screen. It is not a secret. The player still needs a linked BPhone Minecraft identity on that server to install or run server-targeted apps.

The add-on does not patch, bundle, or redistribute Eaglercraft. Client HTML templates and extension APIs vary by Eaglercraft distribution, so the script must be connected using the deployment's permitted custom-client mechanism. If the host's Content Security Policy blocks modules or styles, configure it to allow the add-on's own origin.

## Tests

Run `npm test` from the repository root.

## Local UI preview

Serve this directory with any static file server and open `preview.html`. For a backend on a non-default URL, pass it as the `backend` query parameter, for example `preview.html?backend=http://localhost:3102`.
