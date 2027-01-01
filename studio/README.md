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

Studio creates declarative v2 apps with pages, text blocks, navigation buttons, BPhone profile/server/contacts/messages actions, and a live preview. The API validates the manifest and derives the permission list; players approve those permissions when installing in the NeoForge mod or Eaglercraft add-on. Apps do not run JavaScript or HTML.

## Finish provider configuration

1. In Render, set `CORS_ORIGIN` to your deployed site origin (for example, `https://your-site.netlify.app`) so the browser can call the API.
2. In Supabase Auth URL settings, set the deployed site as the Site URL and add its root URL as a redirect URL. Add `http://localhost:3000/studio/` for the backend-hosted local Studio.
3. Configure GitHub as a Supabase Auth provider using Supabase's displayed OAuth callback URL. The callback URL is the Supabase Auth URL, not your Netlify/Vercel URL.

For local development, `npm run dev` from the repository root still serves Studio at `http://localhost:3000/studio`; it calls the API on the same origin.
