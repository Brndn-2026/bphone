import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app";
import { createDatabase, type SqliteDatabase } from "../src/database";
import { randomUUID } from "node:crypto";

async function startTestServer() {
  const db = createDatabase(":memory:");
  const server = createApp(db).listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const port = (server.address() as AddressInfo).port;
  return { db, server, baseUrl: `http://127.0.0.1:${port}` };
}

async function request(baseUrl: string, path: string, options: {
  method?: string;
  body?: unknown;
  token?: string;
  copilotToken?: string;
  serverCredential?: string;
} = {}) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.copilotToken) headers["x-github-copilot-token"] = options.copilotToken;
  if (options.serverCredential) headers["x-bphone-server-credential"] = options.serverCredential;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}

async function registerAccount(baseUrl: string, username: string) {
  return request(baseUrl, "/api/auth/register", {
    method: "POST",
    body: {
      username,
      email: `${username}@example.com`,
      password: "A-secure-password-123"
    }
  });
}

async function registerServer(baseUrl: string, token: string, name: string) {
  const registered = await request(baseUrl, "/api/servers/register", {
    method: "POST",
    token,
    body: {
      name,
      publicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestOnly"
    }
  });
  await request(baseUrl, `/api/servers/${registered.body.id}/activate`, {
    method: "POST",
    serverCredential: registered.body.credential
  });
  return registered.body;
}

function linkPlayerToServer(db: SqliteDatabase, accountId: string, serverId: string, username: string) {
  db.prepare(`
    INSERT INTO minecraft_identity_links
      (id, account_id, server_id, minecraft_uuid, minecraft_name, verified_at)
    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `).run(randomUUID(), accountId, serverId, randomUUID(), username);
}

const appDefinition = {
  slug: "hello-phone",
  name: "Hello Phone",
  description: "A simple text app",
  version: "1.0.0",
  manifest: {
    schemaVersion: 1,
    pages: [{ title: "Welcome", body: "Hello from a declarative BPhone app." }]
  }
};

const runtimeAppDefinition = {
  slug: "runtime-showcase",
  name: "Runtime showcase",
  description: "Uses approved BPhone actions",
  version: "1.0.0",
  manifest: {
    schemaVersion: 2,
    permissions: [
      "profile.read",
      "server.info.read",
      "contacts.read",
      "messages.read",
      "messages.send"
    ],
    pages: [{
      id: "home",
      title: "Home",
      blocks: [
        { type: "text", text: "Welcome to BPhone." },
        { type: "button", label: "Profile", action: { type: "profile" } },
        { type: "button", label: "Server", action: { type: "server-info" } },
        { type: "button", label: "Contacts", action: { type: "contacts" } },
        { type: "button", label: "Messages", action: { type: "messages" } }
      ]
    }]
  }
};

describe("BPhone app marketplace", () => {
  let server: Server | undefined;
  let db: SqliteDatabase | undefined;

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    db?.close();
  });

  it("keeps drafts private and supports publishing, installation, and removal", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;
    const developer = await registerAccount(started.baseUrl, "developer");
    const player = await registerAccount(started.baseUrl, "player");
    const developerToken = developer.body.accessToken as string;
    const playerToken = player.body.accessToken as string;
    const targetServer = await registerServer(started.baseUrl, developerToken, "Developer server");
    const policy = await request(started.baseUrl, `/api/servers/${targetServer.id}/app-policy`, {
      method: "PUT",
      token: developerToken,
      body: { allowCustomAppInstalls: true, allowCustomAppPublishing: true }
    });
    expect(policy.status).toBe(200);
    linkPlayerToServer(db, player.body.account.id, targetServer.id, "player");

    const draft = await request(started.baseUrl, "/api/apps", {
      method: "POST",
      token: developerToken,
      body: appDefinition
    });
    expect(draft.status).toBe(201);
    expect(draft.body.app.status).toBe("draft");
    expect((await request(started.baseUrl, "/api/apps")).body.apps).toHaveLength(0);

    const developerApps = await request(started.baseUrl, "/api/apps/mine", {
      token: developerToken
    });
    expect(developerApps.body.apps).toHaveLength(1);

    const privateInstall = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/install`, {
      method: "POST",
      token: playerToken,
      body: { serverId: targetServer.id }
    });
    expect(privateInstall.status).toBe(404);

    const forbiddenPublish = await request(
      started.baseUrl,
      `/api/apps/${draft.body.app.id}/publish`,
      { method: "POST", token: playerToken, body: { serverId: targetServer.id } }
    );
    expect(forbiddenPublish.status).toBe(404);

    const published = await request(
      started.baseUrl,
      `/api/apps/${draft.body.app.id}/publish`,
      { method: "POST", token: developerToken, body: { serverId: targetServer.id } }
    );
    expect(published.body.app.status).toBe("published");
    expect((await request(started.baseUrl, `/api/apps?serverId=${targetServer.id}`)).body.apps[0].slug)
      .toBe(appDefinition.slug);

    const installed = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/install`, {
      method: "POST",
      token: playerToken,
      body: { serverId: targetServer.id }
    });
    expect(installed.body.installed).toBe(true);

    const installedApps = await request(started.baseUrl, `/api/apps/installed?serverId=${targetServer.id}`, {
      token: playerToken
    });
    expect(installedApps.body.apps).toHaveLength(1);
    expect(installedApps.body.apps[0].manifest.pages[0].body)
      .toBe(appDefinition.manifest.pages[0].body);

    const noLegacyActions = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/actions`, {
      method: "POST",
      token: playerToken,
      body: { action: "profile" }
    });
    expect(noLegacyActions.status).toBe(403);

    const removed = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/install`, {
      method: "DELETE",
      token: playerToken
    });
    expect(removed.body.removed).toBe(true);
    expect((await request(started.baseUrl, `/api/apps/installed?serverId=${targetServer.id}`, {
      token: playerToken
    })).body.apps).toHaveLength(0);

    const auditActions = db!.prepare("SELECT action FROM audit_log").all()
      .map((row: unknown) => (row as { action: string }).action);
    expect(auditActions).toContain("app.created");
    expect(auditActions).toContain("app.published");
    expect(auditActions).toContain("app.installed");
    expect(auditActions).toContain("app.uninstalled");
  });

  it("enforces server-owner app publishing and install policies", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;
    const owner = await registerAccount(started.baseUrl, "owner");
    const developer = await registerAccount(started.baseUrl, "developer");
    const player = await registerAccount(started.baseUrl, "player");
    const ownerToken = owner.body.accessToken as string;
    const developerToken = developer.body.accessToken as string;
    const playerToken = player.body.accessToken as string;
    const targetServer = await registerServer(started.baseUrl, ownerToken, "Policy server");
    const draft = await request(started.baseUrl, "/api/apps", {
      method: "POST",
      token: developerToken,
      body: { ...appDefinition, slug: "policy-app" }
    });

    const deniedPublish = await request(
      started.baseUrl,
      `/api/apps/${draft.body.app.id}/publish`,
      { method: "POST", token: developerToken, body: { serverId: targetServer.id } }
    );
    expect(deniedPublish.status).toBe(403);

    const deniedSettingsChange = await request(
      started.baseUrl,
      `/api/servers/${targetServer.id}/app-policy`,
      {
        method: "PUT",
        token: developerToken,
        body: { allowCustomAppInstalls: true, allowCustomAppPublishing: true }
      }
    );
    expect(deniedSettingsChange.status).toBe(404);

    await request(started.baseUrl, `/api/servers/${targetServer.id}/app-policy`, {
      method: "PUT",
      token: ownerToken,
      body: { allowCustomAppInstalls: false, allowCustomAppPublishing: true }
    });
    const published = await request(
      started.baseUrl,
      `/api/apps/${draft.body.app.id}/publish`,
      { method: "POST", token: developerToken, body: { serverId: targetServer.id } }
    );
    expect(published.status).toBe(200);

    const hiddenMarketplace = await request(
      started.baseUrl,
      `/api/apps?serverId=${targetServer.id}`
    );
    expect(hiddenMarketplace.status).toBe(403);
    const deniedInstall = await request(
      started.baseUrl,
      `/api/apps/${draft.body.app.id}/install`,
      { method: "POST", token: playerToken, body: { serverId: targetServer.id } }
    );
    expect(deniedInstall.status).toBe(403);

    await request(started.baseUrl, `/api/servers/${targetServer.id}/app-policy`, {
      method: "PUT",
      token: ownerToken,
      body: { allowCustomAppInstalls: true, allowCustomAppPublishing: true }
    });
    const unlinkedInstall = await request(
      started.baseUrl,
      `/api/apps/${draft.body.app.id}/install`,
      { method: "POST", token: playerToken, body: { serverId: targetServer.id } }
    );
    expect(unlinkedInstall.status).toBe(403);
    linkPlayerToServer(db, player.body.account.id, targetServer.id, "player");
    const installed = await request(
      started.baseUrl,
      `/api/apps/${draft.body.app.id}/install`,
      { method: "POST", token: playerToken, body: { serverId: targetServer.id } }
    );
    expect(installed.status).toBe(200);
    const visibleMarketplace = await request(
      started.baseUrl,
      `/api/apps?serverId=${targetServer.id}`
    );
    expect(visibleMarketplace.body.apps).toHaveLength(1);
  });

  it("rejects malformed or duplicate apps", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;
    const developer = await registerAccount(started.baseUrl, "developer");
    const token = developer.body.accessToken as string;

    const malformed = await request(started.baseUrl, "/api/apps", {
      method: "POST",
      token,
      body: { ...appDefinition, manifest: { schemaVersion: 1, code: "alert(1)" } }
    });
    expect(malformed.status).toBe(400);

    expect((await request(started.baseUrl, "/api/apps", {
      method: "POST",
      token,
      body: appDefinition
    })).status).toBe(201);
    const duplicate = await request(started.baseUrl, "/api/apps", {
      method: "POST",
      token,
      body: appDefinition
    });
    expect(duplicate.status).toBe(409);
  });

  it("runs declared app actions only with install-time grants", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;
    const developer = await registerAccount(started.baseUrl, "runtime_developer");
    const player = await registerAccount(started.baseUrl, "runtime_player");
    const friend = await registerAccount(started.baseUrl, "runtime_friend");
    const developerToken = developer.body.accessToken as string;
    const playerToken = player.body.accessToken as string;
    const friendToken = friend.body.accessToken as string;
    const targetServer = await registerServer(started.baseUrl, developerToken, "Runtime server");
    await request(started.baseUrl, `/api/servers/${targetServer.id}/app-policy`, {
      method: "PUT",
      token: developerToken,
      body: { allowCustomAppInstalls: true, allowCustomAppPublishing: true }
    });
    linkPlayerToServer(db, player.body.account.id, targetServer.id, "runtime_player");

    await request(started.baseUrl, "/api/contacts", {
      method: "POST",
      token: playerToken,
      body: { username: "runtime_friend" }
    });
    await request(started.baseUrl, "/api/contacts", {
      method: "POST",
      token: friendToken,
      body: { username: "runtime_player" }
    });

    const draft = await request(started.baseUrl, "/api/apps", {
      method: "POST",
      token: developerToken,
      body: runtimeAppDefinition
    });
    expect(draft.status).toBe(201);
    expect(draft.body.app.manifest.pages[0].body).toBe("Welcome to BPhone.");
    await request(started.baseUrl, `/api/apps/${draft.body.app.id}/publish`, {
      method: "POST",
      token: developerToken,
      body: { serverId: targetServer.id }
    });

    const badGrant = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/install`, {
      method: "POST",
      token: playerToken,
      body: { serverId: targetServer.id, permissions: ["calls.start"] }
    });
    expect(badGrant.status).toBe(400);

    const installed = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/install`, {
      method: "POST",
      token: playerToken,
      body: { serverId: targetServer.id, permissions: ["profile.read"] }
    });
    expect(installed.body.grantedPermissions).toEqual(["profile.read"]);

    const profile = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/actions`, {
      method: "POST",
      token: playerToken,
      body: { action: "profile" }
    });
    expect(profile.status).toBe(200);
    expect(profile.body.result.account.id).toBe(player.body.account.id);

    const deniedContacts = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/actions`, {
      method: "POST",
      token: playerToken,
      body: { action: "contacts" }
    });
    expect(deniedContacts.status).toBe(403);
    const deniedSend = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/actions`, {
      method: "POST",
      token: playerToken,
      body: {
        action: "send-message",
        contactAccountId: friend.body.account.id,
        content: "This must be denied"
      }
    });
    expect(deniedSend.status).toBe(403);

    await request(started.baseUrl, `/api/apps/${draft.body.app.id}/install`, {
      method: "POST",
      token: playerToken,
      body: {
        serverId: targetServer.id,
        permissions: ["profile.read", "server.info.read", "contacts.read", "messages.read", "messages.send"]
      }
    });
    const serverInfo = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/actions`, {
      method: "POST",
      token: playerToken,
      body: { action: "server-info", serverId: targetServer.id }
    });
    expect(serverInfo.status).toBe(200);
    expect(serverInfo.body.result.server.id).toBe(targetServer.id);

    const contacts = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/actions`, {
      method: "POST",
      token: playerToken,
      body: { action: "contacts" }
    });
    expect(contacts.body.result.contacts).toHaveLength(1);

    const conversations = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/actions`, {
      method: "POST",
      token: playerToken,
      body: { action: "conversations" }
    });
    expect(conversations.status).toBe(200);
    expect(conversations.body.result.conversations).toHaveLength(1);

    const message = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/actions`, {
      method: "POST",
      token: playerToken,
      body: {
        action: "send-message",
        contactAccountId: friend.body.account.id,
        content: "Sent from a BPhone app"
      }
    });
    expect(message.status).toBe(200);
    expect(message.body.result.message.content).toBe("Sent from a BPhone app");
    const conversation = await request(started.baseUrl, `/api/apps/${draft.body.app.id}/actions`, {
      method: "POST",
      token: playerToken,
      body: { action: "conversation", contactAccountId: friend.body.account.id }
    });
    expect(conversation.status).toBe(200);
    expect(conversation.body.result.messages[0].content).toBe("Sent from a BPhone app");
  });

  it("rejects invalid app navigation and executable manifest fields", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;
    const developer = await registerAccount(started.baseUrl, "schema_developer");
    const token = developer.body.accessToken as string;

    const invalidManifest = {
      ...runtimeAppDefinition,
      slug: "invalid-runtime",
      manifest: {
        ...runtimeAppDefinition.manifest,
        pages: [{
          id: "home",
          title: "Home",
          blocks: [{
            type: "button",
            label: "Go",
            action: { type: "navigate", pageId: "missing-page" },
            script: "alert(1)"
          }]
        }]
      }
    };
    const invalid = await request(started.baseUrl, "/api/apps", {
      method: "POST",
      token,
      body: invalidManifest
    });
    expect(invalid.status).toBe(400);

    const tooManyActions = await request(started.baseUrl, "/api/apps", {
      method: "POST",
      token,
      body: {
        ...runtimeAppDefinition,
        slug: "too-many-actions",
        manifest: {
          ...runtimeAppDefinition.manifest,
          pages: [{
            ...runtimeAppDefinition.manifest.pages[0],
            blocks: [
              ...runtimeAppDefinition.manifest.pages[0].blocks,
              { type: "button", label: "Another profile", action: { type: "profile" } }
            ]
          }]
        }
      }
    });
    expect(tooManyActions.status).toBe(400);
  });

  it("generates only authenticated, valid app drafts without saving them", async () => {
    const validGeneratedDraft = {
      slug: "welcome-profile",
      name: "Welcome Profile",
      description: "A welcome page with a profile shortcut.",
      version: "1.0.0",
      manifest: {
        schemaVersion: 2,
        permissions: ["profile.read"],
        pages: [{
          id: "home",
          title: "Home",
          blocks: [
            { type: "text", text: "Welcome to BPhone." },
            { type: "button", label: "View profile", action: { type: "profile" } }
          ]
        }]
      }
    };
    let generated: unknown = validGeneratedDraft;
    const calls: Array<{ prompt: string; token: string }> = [];
    const db = createDatabase(":memory:");
    const server = createApp(db, async (prompt, token) => {
      calls.push({ prompt, token });
      return generated;
    }).listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      const unauthenticated = await request(baseUrl, "/api/apps/generate", {
        method: "POST",
        copilotToken: "github-user-token",
        body: { prompt: "Create a profile app" }
      });
      expect(unauthenticated.status).toBe(401);

      const developer = await registerAccount(baseUrl, "copilot_developer");
      const token = developer.body.accessToken as string;
      const missingCopilotToken = await request(baseUrl, "/api/apps/generate", {
        method: "POST",
        token,
        body: { prompt: "Create a profile app" }
      });
      expect(missingCopilotToken.status).toBe(401);

      const invalidPrompt = await request(baseUrl, "/api/apps/generate", {
        method: "POST",
        token,
        copilotToken: "github-user-token",
        body: { prompt: "x" }
      });
      expect(invalidPrompt.status).toBe(400);
      expect(calls).toHaveLength(0);

      const generatedDraft = await request(baseUrl, "/api/apps/generate", {
        method: "POST",
        token,
        copilotToken: "github-user-token",
        body: { prompt: "Create a welcome screen with a profile button" }
      });
      expect(generatedDraft.status).toBe(200);
      expect(generatedDraft.body.app.slug).toBe("welcome-profile");
      expect(generatedDraft.body.app.manifest.pages[0].body).toBe("Welcome to BPhone.");
      expect(calls).toEqual([{
        prompt: "Create a welcome screen with a profile button",
        token: "github-user-token"
      }]);
      expect((await request(baseUrl, "/api/apps/mine", { token })).body.apps).toHaveLength(0);

      generated = {
        ...validGeneratedDraft,
        manifest: {
          ...validGeneratedDraft.manifest,
          pages: [{
            id: "home",
            title: "Home",
            blocks: [{
              type: "button",
              label: "Run code",
              action: { type: "profile" },
              script: "run arbitrary code"
            }]
          }]
        }
      };
      const invalidGeneratedDraft = await request(baseUrl, "/api/apps/generate", {
        method: "POST",
        token,
        copilotToken: "github-user-token",
        body: { prompt: "Make an app" }
      });
      expect(invalidGeneratedDraft.status).toBe(502);

      generated = validGeneratedDraft;
      for (let index = 0; index < 6; index++) {
        const accepted = await request(baseUrl, "/api/apps/generate", {
          method: "POST",
          token,
          copilotToken: "github-user-token",
          body: { prompt: "Create a welcome screen" }
        });
        expect(accepted.status).toBe(200);
      }
      const rateLimited = await request(baseUrl, "/api/apps/generate", {
        method: "POST",
        token,
        copilotToken: "github-user-token",
        body: { prompt: "Create one more app" }
      });
      expect(rateLimited.status).toBe(429);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    }
  });

  it("serves the BPhone Studio frontend from the backend", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;

    const page = await fetch(`${started.baseUrl}/studio/`);
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(html).toContain("BPhone Studio");

    const script = await fetch(`${started.baseUrl}/studio/studio.js`);
    expect(script.status).toBe(200);
    expect(await script.text()).toContain("login-form");

    const supabaseSdk = await fetch(`${started.baseUrl}/studio/vendor/supabase.js`);
    expect(supabaseSdk.status).toBe(200);
    expect(await supabaseSdk.text()).toContain("createClient");
  });
});
