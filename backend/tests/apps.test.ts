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
  serverCredential?: string;
} = {}) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.token) headers.authorization = `Bearer ${options.token}`;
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
