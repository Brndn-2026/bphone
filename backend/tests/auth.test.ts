import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app";
import { createDatabase } from "../src/database";

async function startTestServer() {
  const db = createDatabase(":memory:");
  const app = createApp(db);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const port = (server.address() as AddressInfo).port;
  return { db, server, baseUrl: `http://127.0.0.1:${port}` };
}

async function post(baseUrl: string, path: string, body: unknown, token?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}

describe("BPhone backend", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it("registers, authenticates, reads profile, and revokes a session", async () => {
    const started = await startTestServer();
    server = started.server;
    const registered = await post(started.baseUrl, "/api/auth/register", {
      username: "alex",
      email: "alex@example.com",
      password: "A-secure-password-123"
    });
    expect(registered.status).toBe(201);
    expect(registered.body.account.username).toBe("alex");
    expect(registered.body.accessToken).toBeTypeOf("string");

    const profile = await fetch(`${started.baseUrl}/api/auth/me`, {
      headers: { authorization: `Bearer ${registered.body.accessToken}` }
    });
    expect(profile.status).toBe(200);

    const logout = await post(started.baseUrl, "/api/auth/logout", {}, registered.body.accessToken);
    expect(logout.status).toBe(204);

    const revokedProfile = await fetch(`${started.baseUrl}/api/auth/me`, {
      headers: { authorization: `Bearer ${registered.body.accessToken}` }
    });
    expect(revokedProfile.status).toBe(401);
  });

  it("rejects duplicate and weak credentials", async () => {
    const started = await startTestServer();
    server = started.server;
    const first = await post(started.baseUrl, "/api/auth/register", {
      username: "player",
      email: "player@example.com",
      password: "A-secure-password-123"
    });
    expect(first.status).toBe(201);

    const duplicate = await post(started.baseUrl, "/api/auth/register", {
      username: "player",
      email: "different@example.com",
      password: "A-different-password-123"
    });
    expect(duplicate.status).toBe(409);

    const weak = await post(started.baseUrl, "/api/auth/register", {
      username: "other",
      email: "other@example.com",
      password: "short"
    });
    expect(weak.status).toBe(400);
  });

  it("rejects an expired access session and refresh token", async () => {
    const started = await startTestServer();
    server = started.server;
    const registered = await post(started.baseUrl, "/api/auth/register", {
      username: "expired",
      email: "expired@example.com",
      password: "A-secure-password-123"
    });
    started.db.prepare("UPDATE sessions SET expires_at = ? WHERE account_id = ?")
      .run(new Date(Date.now() - 60_000).toISOString(), registered.body.account.id);

    const profile = await fetch(`${started.baseUrl}/api/auth/me`, {
      headers: { authorization: `Bearer ${registered.body.accessToken}` }
    });
    expect(profile.status).toBe(401);

    const refresh = await post(started.baseUrl, "/api/auth/refresh", {
      refreshToken: registered.body.refreshToken
    });
    expect(refresh.status).toBe(401);
  });

  it("registers a server and accepts server heartbeat credentials", async () => {
    const started = await startTestServer();
    server = started.server;
    const account = await post(started.baseUrl, "/api/auth/register", {
      username: "admin",
      email: "admin@example.com",
      password: "A-secure-admin-password"
    });
    const registration = await post(started.baseUrl, "/api/servers/register", {
      name: "Survival World",
      publicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestOnly"
    }, account.body.accessToken);
    expect(registration.status).toBe(201);
    expect(registration.body.credential).toBeTypeOf("string");

    const activation = await fetch(`${started.baseUrl}/api/servers/${registration.body.id}/activate`, {
      method: "POST",
      headers: { "x-bphone-server-credential": registration.body.credential }
    });
    expect(activation.status).toBe(200);

    const wrongServer = await fetch(`${started.baseUrl}/api/servers/not-this-server/heartbeat`, {
      method: "POST",
      headers: { "x-bphone-server-credential": registration.body.credential }
    });
    expect(wrongServer.status).toBe(403);

    const heartbeat = await fetch(`${started.baseUrl}/api/servers/${registration.body.id}/heartbeat`, {
      method: "POST",
      headers: { "x-bphone-server-credential": registration.body.credential }
    });
    expect(heartbeat.status).toBe(200);
  });

  it("returns health status", async () => {
    const started = await startTestServer();
    server = started.server;
    const response = await fetch(`${started.baseUrl}/api/health`, {
      headers: { origin: "http://localhost:3170" }
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(response.headers.get("access-control-allow-origin")).toBe("http://localhost:3170");
    expect(await response.json()).toEqual({ status: "ok", service: "bphone-backend" });
  });

  it("exposes only the public website auth configuration", async () => {
    const started = await startTestServer();
    server = started.server;
    const response = await fetch(`${started.baseUrl}/api/auth/web/config`);
    const body = await response.json() as { enabled: boolean; supabaseUrl?: string; supabaseAnonKey?: string };
    expect(response.status).toBe(200);
    expect(typeof body.enabled).toBe("boolean");
    if (body.enabled) {
      expect(body.supabaseUrl).toMatch(/^https:\/\//);
      expect(body.supabaseAnonKey).toBeTypeOf("string");
    }

    const bootstrap = await post(started.baseUrl, "/api/auth/web/bootstrap", {});
    expect(bootstrap.status).toBe(401);
  });
});
