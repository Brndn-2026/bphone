# BPhone website and server app controls

## Website sign-in

The Studio website uses Supabase Auth for email/password and GitHub sign-in. It can be hosted by the backend at `/studio` for local development or deployed separately to Vercel; phone clients continue using BPhone's existing authentication endpoints and tokens. The website sends Supabase access tokens to the API; the backend verifies them and maps them to a BPhone account. See [studio/README.md](../studio/README.md) for the Vercel deployment steps.

Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` in the backend environment. The anon/publishable key is public and is returned to the Studio page; never use a service-role key in the browser or add one to this project.

In Supabase Authentication settings:

1. For a Vercel deployment, set the Vercel domain as the Site URL and allow its root URL as a redirect URL. Add `http://localhost:3000/studio/` for local development.
2. To enable GitHub sign-in, create a GitHub OAuth App. Set its callback URL to Supabase's displayed Auth callback, `https://<project-ref>.supabase.co/auth/v1/callback`, then enter its client ID and secret in Supabase's GitHub provider settings.
3. If email confirmation is enabled, users must confirm their email before the website can create or link a BPhone profile.

An existing BPhone account is linked when the signed-in Supabase user has the same verified email. Its phone password and existing BPhone data remain unchanged. A new website user gets a BPhone profile and can set a separate phone-client password in Studio. Username collisions must be resolved by choosing another username; accounts are not merged based on unverified email addresses.

## Per-server custom apps

Server owners can register servers in Studio, activate them with the Paper plugin's server credential, then independently enable:

- **Players can install and run apps** — exposes the server's approved marketplace catalog and permits installations for that server.
- **Developers can publish apps** — lets developers target that server when publishing their own app.

New apps are published to one target server. The API checks the target server's active state and policy for catalog reads, installs, and publishing. A player must also have linked a Minecraft identity on that server before installing or listing installed apps. Legacy apps without a server target remain listed in the global catalog, but installations still require a server ID with app installation enabled.

Set the server's BPhone ID in the NeoForge client's `serverId` config option so the in-game marketplace can request the server-specific catalog and installed apps. The server ID is visible in Studio. The server credential is separate and must remain in the Paper server configuration.

Apps remain declarative text manifests; Studio does not accept or execute arbitrary scripts or HTML.
