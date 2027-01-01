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

describe("public Paper server information", () => {
  let server: Server | undefined;
  let db: SqliteDatabase | undefined;

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    db?.close();
  });

  it("publishes only validated aggregate game information from the matching active server", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;
    const account = await request(started.baseUrl, "/api/auth/register", {
      method: "POST",
      body: {
        username: "serverowner",
        email: "serverowner@example.com",
        password: "A-secure-password-123"
      }
    });
    const registered = await request(started.baseUrl, "/api/servers/register", {
      method: "POST",
      token: account.body.accessToken,
      body: { name: "Paper test", publicKey: "-----BEGIN PUBLIC KEY----- test" }
    });
    const serverId = registered.body.id as string;
    const credential = registered.body.credential as string;
    await request(started.baseUrl, `/api/servers/${serverId}/activate`, {
      method: "POST",
      serverCredential: credential,
      body: {}
    });

    const beforeUpdate = await request(started.baseUrl, `/api/servers/${serverId}/info`);
    expect(beforeUpdate.status).toBe(200);
    expect(beforeUpdate.body.server.infoAvailable).toBe(false);

    const info = {
      playerCount: 3,
      maxPlayers: 40,
      gameVersion: "1.21.4",
      motd: "A test Paper server",
      worlds: ["world", "world_nether", "world_the_end"]
    };
    const updated = await request(started.baseUrl, `/api/servers/${serverId}/info`, {
      method: "POST",
      serverCredential: credential,
      body: info
    });
    expect(updated.body.ok).toBe(true);

    const publicInfo = await request(started.baseUrl, `/api/servers/${serverId}/info`);
    expect(publicInfo.body.server.player_count).toBe(3);
    expect(publicInfo.body.server.worlds).toEqual(info.worlds);
    expect(publicInfo.body.server.infoAvailable).toBe(true);

    const publicList = await request(started.baseUrl, "/api/servers");
    expect(publicList.body.servers).toHaveLength(1);
    expect(publicList.body.servers[0].name).toBe("Paper test");
    expect(publicList.body.servers[0]).not.toHaveProperty("public_key");
    expect(publicList.body.servers[0]).not.toHaveProperty("credential_hash");

    const malformed = await request(started.baseUrl, `/api/servers/${serverId}/info`, {
      method: "POST",
      serverCredential: credential,
      body: { ...info, playerCount: -1 }
    });
    expect(malformed.status).toBe(400);

    const wrongCredential = await request(started.baseUrl, `/api/servers/${serverId}/info`, {
      method: "POST",
      serverCredential: "wrong",
      body: info
    });
    expect(wrongCredential.status).toBe(401);
  });
});
