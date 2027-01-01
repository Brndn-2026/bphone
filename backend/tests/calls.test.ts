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

async function addContact(baseUrl: string, alice: string, bob: string) {
  const requestContact = await request(baseUrl, "/api/contacts", {
    method: "POST",
    token: alice,
    body: { username: "bob" }
  });
  await request(baseUrl, `/api/contacts/${requestContact.body.id}/accept`, {
    method: "POST",
    token: bob,
    body: {}
  });
}

describe("call signaling and client capabilities", () => {
  let server: Server | undefined;
  let db: SqliteDatabase | undefined;

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    db?.close();
  });

  it("negotiates mutual features and authorizes offer, answer, and ICE signaling", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;
    const alice = await registerAccount(started.baseUrl, "alice");
    const bob = await registerAccount(started.baseUrl, "bob");
    const carol = await registerAccount(started.baseUrl, "carol");
    const aliceToken = alice.body.accessToken as string;
    const bobToken = bob.body.accessToken as string;
    await addContact(started.baseUrl, aliceToken, bobToken);

    await request(started.baseUrl, "/api/capabilities", {
      method: "POST",
      token: aliceToken,
      body: {
        clientId: "alice-neoforge",
        clientType: "neoforge",
        clientVersion: "0.1.0",
        features: ["calls.audio", "calls.video", "calls.signaling.v1"]
      }
    });
    await request(started.baseUrl, "/api/capabilities", {
      method: "POST",
      token: bobToken,
      body: {
        clientId: "bob-eagler",
        clientType: "eaglercraft",
        clientVersion: "0.1.0",
        features: ["calls.audio", "calls.signaling.v1"]
      }
    });

    const negotiation = await request(started.baseUrl, "/api/capabilities/negotiate", {
      method: "POST",
      token: aliceToken,
      body: { peerAccountId: bob.body.account.id, clientId: "alice-neoforge" }
    });
    expect(negotiation.body.features).toEqual(["calls.audio", "calls.signaling.v1"]);

    const unsupportedVideo = await request(started.baseUrl, "/api/calls", {
      method: "POST",
      token: aliceToken,
      body: {
        recipientAccountId: bob.body.account.id,
        clientId: "alice-neoforge",
        callType: "video",
        offerSdp: "video offer"
      }
    });
    expect(unsupportedVideo.status).toBe(409);

    const created = await request(started.baseUrl, "/api/calls", {
      method: "POST",
      token: aliceToken,
      body: {
        recipientAccountId: bob.body.account.id,
        clientId: "alice-neoforge",
        callType: "audio",
        offerSdp: "audio offer"
      }
    });
    expect(created.status).toBe(201);
    const callId = created.body.call.id as string;

    const unauthorizedRead = await request(started.baseUrl, `/api/calls/${callId}/candidates`, {
      token: carol.body.accessToken
    });
    expect(unauthorizedRead.status).toBe(404);

    const unsupportedAnswer = await request(started.baseUrl, `/api/calls/${callId}/answer`, {
      method: "POST",
      token: bobToken,
      body: { accepted: true, clientId: "missing-client", answerSdp: "answer" }
    });
    expect(unsupportedAnswer.status).toBe(409);

    const accepted = await request(started.baseUrl, `/api/calls/${callId}/answer`, {
      method: "POST",
      token: bobToken,
      body: { accepted: true, clientId: "bob-eagler", answerSdp: "audio answer" }
    });
    expect(accepted.body.call.status).toBe("accepted");

    const sentCandidate = await request(started.baseUrl, `/api/calls/${callId}/candidates`, {
      method: "POST",
      token: aliceToken,
      body: { candidate: "candidate:1 1 UDP 1 127.0.0.1 5000 typ host", sdpMid: "0" }
    });
    const receivedCandidates = await request(
      started.baseUrl,
      `/api/calls/${callId}/candidates?after=0`,
      { token: bobToken }
    );
    expect(receivedCandidates.body.candidates[0].id).toBe(sentCandidate.body.signalId);
    expect(receivedCandidates.body.candidates[0].candidate.candidate).toContain("typ host");

    const ended = await request(started.baseUrl, `/api/calls/${callId}/end`, {
      method: "POST",
      token: bobToken,
      body: {}
    });
    expect(ended.body.ended).toBe(true);
    expect((await request(started.baseUrl, "/api/calls", { token: aliceToken }))
      .body.calls).toHaveLength(0);
  });

  it("rejects call attempts to unaccepted contacts and invalid capability registrations", async () => {
    const started = await startTestServer();
    server = started.server;
    db = started.db;
    const alice = await registerAccount(started.baseUrl, "alice");
    const bob = await registerAccount(started.baseUrl, "bob");
    const aliceToken = alice.body.accessToken as string;

    const invalidCapabilities = await request(started.baseUrl, "/api/capabilities", {
      method: "POST",
      token: aliceToken,
      body: {
        clientId: "unsafe client id",
        clientType: "neoforge",
        clientVersion: "0.1.0",
        features: ["calls.audio"]
      }
    });
    expect(invalidCapabilities.status).toBe(400);

    const noContact = await request(started.baseUrl, "/api/calls", {
      method: "POST",
      token: aliceToken,
      body: {
        recipientAccountId: bob.body.account.id,
        clientId: "alice-neoforge",
        callType: "audio",
        offerSdp: "audio offer"
      }
    });
    expect(noContact.status).toBe(403);
  });
});
