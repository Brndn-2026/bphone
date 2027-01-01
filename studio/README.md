# BPhone Studio on Netlify or Vercel

## Netlify

The repository includes a root `netlify.toml` that configures these settings:

- **Base directory:** `studio`
- **Build command:** `npm ci && npm run build`
- **Publish directory:** `dist`
- **Environment variable:** `BPHONE_API_URL` = the Render API origin, such as `https://bphone-api.example.onrender.com` (do not append `/api`)
- **Node version:** 22 or later

The build publishes `studio/dist/index.html` at the Netlify site root, so opening the site URL loads BPhone Studio directly. Set `BPHONE_API_URL` in the Netlify site environment variables and redeploy after changing it.

## Vercel

Import the repository, set the project **Root Directory** to `studio`, and configure `BPHONE_API_URL` to the Render API origin above.

The static build bundles the Supabase browser SDK and embeds the public API origin. No Supabase service-role key belongs in the site configuration.

Studio creates declarative v2 apps with pages, text blocks, navigation buttons, BPhone profile/server/contacts/messages actions, and a live preview. Users can optionally connect GitHub Copilot to generate an editable draft; each person must have Copilot access on their own GitHub account. The provider token stays in browser session storage and is sent only to the BPhone API for generation. The API uses a tool-free Copilot SDK session, removes temporary runtime data after generation, validates the manifest, and returns a draft without saving it. The user reviews and saves the draft explicitly. Players approve app permissions when installing in the NeoForge mod or Eaglercraft add-on. Apps do not run JavaScript or HTML.

## Finish provider configuration

1. In Render, set `CORS_ORIGIN` to your deployed site origin (for example, `https://your-site.netlify.app`) so the browser can call the API.
2. In Supabase Auth URL settings, set the deployed site as the Site URL and add its root URL as a redirect URL. Add `http://localhost:3000/studio/` for the backend-hosted local Studio.
3. Configure GitHub as a Supabase Auth provider using Supabase's displayed OAuth callback URL. The callback URL is the Supabase Auth URL, not your Netlify/Vercel URL.
4. If users will sign in with email/password and then connect GitHub from the editor, enable **Manual identity linking** in Supabase Auth settings. Users who sign in with GitHub initially do not need this extra linking step.

The backend Copilot SDK requires Node.js 22.12 or later. Each generation request uses the user's own GitHub OAuth token and Copilot access; BPhone does not provide a shared model key. The API limits generation to 10 requests per account per 15 minutes. Keep the deployed Studio and API on HTTPS.
If a user previously linked GitHub but no longer has a Copilot token in the current browser session, sign out and use **Continue with GitHub** to reauthorize.

For local development, run `npm run dev` from the repository root and open `http://localhost:3000/studio/`. Do not open `studio/index.html` with VS Code Live Server: the source page relies on the backend to serve `/studio/vendor/supabase.js` and `/api/auth/web/config`. Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` for the backend to enable website sign-in. A standalone static build instead copies the Supabase browser SDK into `dist/vendor` and uses `BPHONE_API_URL` to reach the backend.
