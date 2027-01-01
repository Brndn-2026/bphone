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
} = {}) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}

async function register(baseUrl: string, username: string) {
  return request(baseUrl, "/api/auth/register", {
    method: "POST",
    body: {
      username,
      email: `${username}@example.com`,
      password: "A-secure-password-123"
    }
  });
}

describe("BPhone messaging API", () => {
  let server: Server | undefined;
  let db: SqliteDatabase | undefined;

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    db?.close();
  });

  it("supports contact requests, reciprocal acceptance, direct messages, delivery, and removal", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;
    const alice = await register(started.baseUrl, "alice");
    const bob = await register(started.baseUrl, "bob");
    const carol = await register(started.baseUrl, "carol");
    const aliceToken = alice.body.accessToken as string;
    const bobToken = bob.body.accessToken as string;

    const requestContact = await request(started.baseUrl, "/api/contacts", {
      method: "POST",
      token: aliceToken,
      body: { username: "bob" }
    });
    expect(requestContact.status).toBe(201);
    expect(requestContact.body.status).toBe("pending");

    const pendingForBob = await request(started.baseUrl, "/api/contacts", { token: bobToken });
    expect(pendingForBob.body.contacts).toHaveLength(1);
    expect(pendingForBob.body.contacts[0].direction).toBe("incoming");

    const accepted = await request(
      started.baseUrl,
      `/api/contacts/${requestContact.body.id}/accept`,
      { method: "POST", token: bobToken, body: {} }
    );
    expect(accepted.status).toBe(200);
    expect(accepted.body.accepted).toBe(true);

    const sent = await request(started.baseUrl, `/api/messages/${bob.body.account.id}`, {
      method: "POST",
      token: aliceToken,
      body: { content: "Hello from Eaglercraft" }
    });
    expect(sent.status).toBe(201);
    expect(sent.body.message.delivery_status).toBe("sent");

    const conversation = await request(
      started.baseUrl,
      `/api/messages/${alice.body.account.id}`,
      { token: bobToken }
    );
    expect(conversation.status).toBe(200);
    expect(conversation.body.messages).toHaveLength(1);
    expect(conversation.body.messages[0].delivery_status).toBe("delivered");

    const aliceConversation = await request(
      started.baseUrl,
      `/api/messages/${bob.body.account.id}`,
      { token: aliceToken }
    );
    expect(aliceConversation.body.messages[0].delivery_status).toBe("delivered");

    const summaries = await request(started.baseUrl, "/api/messages/conversations", { token: aliceToken });
    expect(summaries.body.conversations[0].last_message).toBe("Hello from Eaglercraft");

    const blocked = await request(
      started.baseUrl,
      `/api/messages/${bob.body.account.id}`,
      { method: "POST", token: carol.body.accessToken, body: { content: "Unwanted" } }
    );
    expect(blocked.status).toBe(403);

    const aliceContacts = await request(started.baseUrl, "/api/contacts", { token: aliceToken });
    const removal = await request(started.baseUrl, `/api/contacts/${aliceContacts.body.contacts[0].id}`, {
      method: "DELETE",
      token: aliceToken
    });
    expect(removal.body.removed).toBe(true);
    const removedConversation = await request(
      started.baseUrl,
      `/api/messages/${bob.body.account.id}`,
      { token: aliceToken }
    );
    expect(removedConversation.status).toBe(403);
  });

  it("validates messages and requires authentication", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;
    const unauthorized = await request(started.baseUrl, "/api/contacts", { method: "POST", body: { username: "player" } });
    expect(unauthorized.status).toBe(401);

    const alice = await register(started.baseUrl, "alice");
    const bob = await register(started.baseUrl, "bob");
    const requestContact = await request(started.baseUrl, "/api/contacts", {
      method: "POST",
      token: alice.body.accessToken,
      body: { username: "bob" }
    });
    await request(started.baseUrl, `/api/contacts/${requestContact.body.id}/accept`, {
      method: "POST",
      token: bob.body.accessToken,
      body: {}
    });

    const empty = await request(started.baseUrl, `/api/messages/${bob.body.account.id}`, {
      method: "POST",
      token: alice.body.accessToken,
      body: { content: "   " }
    });
    expect(empty.status).toBe(400);

    const tooLong = await request(started.baseUrl, `/api/messages/${bob.body.account.id}`, {
      method: "POST",
      token: alice.body.accessToken,
      body: { content: "x".repeat(2001) }
    });
    expect(tooLong.status).toBe(400);
  });

  it("rate limits repeated contact requests", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;
    const alice = await register(started.baseUrl, "alice");

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await request(started.baseUrl, "/api/contacts", {
        method: "POST",
        token: alice.body.accessToken,
        body: { username: "missing-player" }
      });
      expect(response.status).toBe(404);
    }

    const limited = await request(started.baseUrl, "/api/contacts", {
      method: "POST",
      token: alice.body.accessToken,
      body: { username: "missing-player" }
    });
    expect(limited.status).toBe(429);
  });
});
