# BPhone Eaglercraft client add-on

This is a browser-native add-on for Eaglercraft pages. It is not a Forge or NeoForge JAR: Eaglercraft runs in a browser and does not load desktop Java mods. The add-on mounts a small native DOM overlay in the same game page and communicates with BPhone using browser `fetch`.

## What works

- In-page phone launcher and responsive panel
- Backend health display
- Account sign-in, profile display, and sign-out
- Contact requests, acceptance/removal, conversations, direct messages, and delivery status
- Conversation refresh while its screen is open
- Password fields are cleared after sign-in; access tokens remain in memory only
- No external browser, third-party runtime, or client-provided permissions

Calls, video calls, and game-specific integrations are not shown as functional yet because their backend APIs and capability support are not implemented.

## Include it in an Eaglercraft client build

Serve this directory from the same origin as your client build. Add the stylesheet and module script to the client page template (or the supported custom-client extension point):

```html
<link rel="stylesheet" href="/bphone/bphone.css">
<script type="module" src="/bphone/bphone-eagler.js"
        data-backend-url="https://your-bphone-host.example"></script>
```

For local development, set `data-backend-url` to `http://localhost:3000`. If the BPhone API is hosted on another origin, configure its `CORS_ORIGIN` to allow the exact Eaglercraft client origin. Do not put an account password or server credential in the page markup.

The add-on does not patch, bundle, or redistribute Eaglercraft. Client HTML templates and extension APIs vary by Eaglercraft distribution, so the script must be connected using the deployment's permitted custom-client mechanism. If the host's Content Security Policy blocks modules or styles, configure it to allow the add-on's own origin.

## Tests

Run `npm test` from the repository root.

## Local UI preview

Serve this directory with any static file server and open `preview.html`. For a backend on a non-default URL, pass it as the `backend` query parameter, for example `preview.html?backend=http://localhost:3102`.
