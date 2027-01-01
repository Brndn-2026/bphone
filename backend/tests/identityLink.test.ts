import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app";
import { createDatabase, type SqliteDatabase } from "../src/database";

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

describe("Minecraft identity linking", () => {
  let server: Server | undefined;
  let db: SqliteDatabase | undefined;

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    db?.close();
  });

  it("links only through a server-issued, short-lived, single-use challenge", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;

    const alice = await registerAccount(started.baseUrl, "alice");
    const bob = await registerAccount(started.baseUrl, "bob");
    const aliceLogin = await request(started.baseUrl, "/api/auth/login", {
      method: "POST",
      body: { identity: "alice", password: "A-secure-password-123" }
    });
    expect(aliceLogin.status).toBe(200);
    const serverRegistration = await request(started.baseUrl, "/api/servers/register", {
      method: "POST",
      token: alice.body.accessToken,
      body: { name: "Test server", publicKey: "-----BEGIN PUBLIC KEY----- test" }
    });
    const { id: serverId, credential } = serverRegistration.body;

    const activated = await request(started.baseUrl, `/api/servers/${serverId}/activate`, {
      method: "POST",
      serverCredential: credential,
      body: {}
    });
    expect(activated.body.active).toBe(true);
    const heartbeat = await request(started.baseUrl, `/api/servers/${serverId}/heartbeat`, {
      method: "POST",
      serverCredential: credential,
      body: {}
    });
    expect(heartbeat.body.ok).toBe(true);

    const minecraftUuid = "123e4567-e89b-12d3-a456-426614174000";
    const challengeResponse = await request(
      started.baseUrl,
      `/api/servers/${serverId}/identity-challenges`,
      {
        method: "POST",
        serverCredential: credential,
        body: { minecraftUuid, minecraftName: "MinecraftPlayer" }
      }
    );
    expect(challengeResponse.status).toBe(201);
    expect(challengeResponse.body.challenge).toHaveLength(43);
    expect(challengeResponse.body.expiresAt).toBeDefined();

    const claim = await request(started.baseUrl, "/api/identities/claim", {
      method: "POST",
      token: alice.body.accessToken,
      body: { challenge: challengeResponse.body.challenge }
    });
    expect(claim.status).toBe(201);
    expect(claim.body.identity.minecraft_uuid).toBe(minecraftUuid);
    expect(claim.body.identity.minecraft_name).toBe("MinecraftPlayer");

    const replay = await request(started.baseUrl, "/api/identities/claim", {
      method: "POST",
      token: alice.body.accessToken,
      body: { challenge: challengeResponse.body.challenge }
    });
    expect(replay.status).toBe(400);

    const anotherChallenge = await request(
      started.baseUrl,
      `/api/servers/${serverId}/identity-challenges`,
      {
        method: "POST",
        serverCredential: credential,
        body: { minecraftUuid, minecraftName: "MinecraftPlayer" }
      }
    );
    const conflictingClaim = await request(started.baseUrl, "/api/identities/claim", {
      method: "POST",
      token: bob.body.accessToken,
      body: { challenge: anotherChallenge.body.challenge }
    });
    expect(conflictingClaim.status).toBe(409);

    const aliceIdentities = await request(started.baseUrl, "/api/identities", {
      token: alice.body.accessToken
    });
    const bobIdentities = await request(started.baseUrl, "/api/identities", {
      token: bob.body.accessToken
    });
    expect(aliceIdentities.body.identities).toHaveLength(1);
    expect(bobIdentities.body.identities).toHaveLength(0);

    const unlink = await request(started.baseUrl, `/api/identities/${claim.body.identity.id}`, {
      method: "DELETE",
      token: alice.body.accessToken
    });
    expect(unlink.body.removed).toBe(true);
    expect((await request(started.baseUrl, "/api/identities", {
      token: alice.body.accessToken
    })).body.identities).toHaveLength(0);

    const expiredChallenge = await request(
      started.baseUrl,
      `/api/servers/${serverId}/identity-challenges`,
      {
        method: "POST",
        serverCredential: credential,
        body: { minecraftUuid, minecraftName: "MinecraftPlayer" }
      }
    );
    const expiredTokenHash = createHash("sha256")
      .update(expiredChallenge.body.challenge)
      .digest("hex");
    db!.prepare("UPDATE identity_link_challenges SET expires_at = ? WHERE token_hash = ?")
      .run(new Date(Date.now() - 60_000).toISOString(), expiredTokenHash);
    const expiredClaim = await request(started.baseUrl, "/api/identities/claim", {
      method: "POST",
      token: alice.body.accessToken,
      body: { challenge: expiredChallenge.body.challenge }
    });
    expect(expiredClaim.status).toBe(400);

    const auditActions = db!.prepare("SELECT action FROM audit_log ORDER BY created_at, rowid").all()
      .map((row: unknown) => (row as { action: string }).action);
    expect(auditActions).toContain("minecraft.identity.linked");
    expect(auditActions).toContain("minecraft.identity.unlinked");
    expect(auditActions).toContain("account.registered");
    expect(auditActions).toContain("account.login.succeeded");
    expect(auditActions).toContain("server.registered");
    expect(auditActions).toContain("server.activated");
    expect(auditActions).toContain("server.heartbeat");
  });

  it("requires the matching active server credential and authenticated account", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;
    const account = await registerAccount(started.baseUrl, "alice");
    const unauthenticated = await request(
      started.baseUrl,
      "/api/identities/claim",
      { method: "POST", body: { challenge: "x".repeat(43) } }
    );
    expect(unauthenticated.status).toBe(401);

    const serverRegistration = await request(started.baseUrl, "/api/servers/register", {
      method: "POST",
      token: account.body.accessToken,
      body: { name: "Test server", publicKey: "-----BEGIN PUBLIC KEY----- test" }
    });
    const challengeBeforeActivation = await request(
      started.baseUrl,
      `/api/servers/${serverRegistration.body.id}/identity-challenges`,
      {
        method: "POST",
        serverCredential: serverRegistration.body.credential,
        body: {
          minecraftUuid: "123e4567-e89b-12d3-a456-426614174000",
          minecraftName: "MinecraftPlayer"
        }
      }
    );
    expect(challengeBeforeActivation.status).toBe(401);
  });
});
