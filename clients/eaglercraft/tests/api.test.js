import { describe, expect, it, vi } from "vitest";
import { BPhoneApi, BPhoneApiError } from "../src/api.js";

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  };
}

describe("Eaglercraft BPhone API adapter", () => {
  it("authenticates, uses its in-memory token for profile, then clears it on logout", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: "test-access-token" }))
      .mockResolvedValueOnce(jsonResponse(200, { account: { username: "Alex" } }))
      .mockResolvedValueOnce({ ok: true, status: 204 });
    const api = new BPhoneApi("https://bphone.example/", fetchImpl);

    await api.login("Alex", "not-stored");
    await expect(api.profile()).resolves.toEqual({ account: { username: "Alex" } });
    await api.logout();

    expect(api.accessToken).toBeNull();
    expect(fetchImpl.mock.calls[1][1].headers.Authorization).toBe("Bearer test-access-token");
    expect(fetchImpl.mock.calls[0][1].credentials).toBe("omit");
  });

  it("requires authentication for profile", async () => {
    const api = new BPhoneApi("https://bphone.example", vi.fn());
    await expect(api.profile()).rejects.toMatchObject({ status: 401 });
  });

  it("accepts only absolute HTTP(S) backend URLs", () => {
    expect(() => new BPhoneApi("not-a-url")).toThrow(/absolute HTTP\(S\) URL/);
    expect(() => new BPhoneApi("file:///bphone")).toThrow(/HTTP or HTTPS/);
  });

  it("calls the fetch implementation with the global receiver", async () => {
    const fetchImpl = vi.fn(function () {
      expect(this).toBe(globalThis);
      return Promise.resolve(jsonResponse(200, { status: "ok" }));
    });
    const api = new BPhoneApi("https://bphone.example", fetchImpl);
    await expect(api.health()).resolves.toEqual({ status: "ok" });
  });

  it("uses authenticated contact and message endpoints", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: "session-token" }))
      .mockResolvedValueOnce(jsonResponse(200, { contacts: [] }))
      .mockResolvedValueOnce(jsonResponse(201, { message: { content: "Hi" } }))
      .mockResolvedValueOnce(jsonResponse(200, { messages: [] }));
    const api = new BPhoneApi("https://bphone.example", fetchImpl);
    await api.login("Alex", "not-stored");
    await api.contacts();
    await api.sendMessage("account/id", "Hi");
    await api.messages("account/id");

    expect(fetchImpl.mock.calls[1][0]).toBe("https://bphone.example/api/contacts");
    expect(fetchImpl.mock.calls[2][0]).toBe("https://bphone.example/api/messages/account%2Fid");
    expect(fetchImpl.mock.calls[2][1].headers.Authorization).toBe("Bearer session-token");
    expect(fetchImpl.mock.calls[3][0]).toBe("https://bphone.example/api/messages/account%2Fid");
  });

  it("uses authenticated app install and runtime-action endpoints", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: "app-token" }))
      .mockResolvedValueOnce(jsonResponse(200, { apps: [] }))
      .mockResolvedValueOnce(jsonResponse(200, { apps: [] }))
      .mockResolvedValueOnce(jsonResponse(200, { installed: true }))
      .mockResolvedValueOnce(jsonResponse(200, { result: { account: {} } }))
      .mockResolvedValueOnce(jsonResponse(200, { removed: true }));
    const api = new BPhoneApi("https://bphone.example", fetchImpl);
    await api.login("Alex", "not-stored");
    await api.listMarketplaceApps("server/id");
    await api.listInstalledApps("server/id");
    await api.installApp("app/id", "server/id", ["profile.read"]);
    await api.runAppAction("app/id", { action: "profile" });
    await api.uninstallApp("app/id");

    expect(fetchImpl.mock.calls[1][0]).toBe("https://bphone.example/api/apps?serverId=server%2Fid");
    expect(fetchImpl.mock.calls[2][0]).toBe("https://bphone.example/api/apps/installed?serverId=server%2Fid");
    expect(fetchImpl.mock.calls[3][0]).toBe("https://bphone.example/api/apps/app%2Fid/install");
    expect(JSON.parse(fetchImpl.mock.calls[3][1].body).permissions).toEqual(["profile.read"]);
    expect(fetchImpl.mock.calls[4][0]).toBe("https://bphone.example/api/apps/app%2Fid/actions");
    expect(fetchImpl.mock.calls[4][1].headers.Authorization).toBe("Bearer app-token");
    expect(fetchImpl.mock.calls[5][1].method).toBe("DELETE");
  });

  it("uses authenticated capability and call-signaling endpoints", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: "call-token" }))
      .mockResolvedValueOnce(jsonResponse(200, { registered: true }))
      .mockResolvedValueOnce(jsonResponse(200, { features: ["calls.audio"] }))
      .mockResolvedValueOnce(jsonResponse(200, { calls: [] }))
      .mockResolvedValueOnce(jsonResponse(201, { call: { id: "call-id" } }))
      .mockResolvedValueOnce(jsonResponse(200, { call: { status: "accepted" } }))
      .mockResolvedValueOnce(jsonResponse(201, { signalId: 1 }))
      .mockResolvedValueOnce(jsonResponse(200, { candidates: [] }))
      .mockResolvedValueOnce(jsonResponse(200, { ended: true }));
    const api = new BPhoneApi("https://bphone.example", fetchImpl);
    await api.login("Alex", "not-stored");
    await api.registerCapabilities({
      clientId: "browser-a",
      clientType: "eaglercraft",
      clientVersion: "0.1.0",
      features: ["calls.audio"]
    });
    await api.negotiateCapabilities("peer-id", "browser-a");
    await api.calls();
    await api.createCall("peer-id", "browser-a", "audio", "offer-sdp");
    await api.answerCall("call-id", true, "browser-a", "answer-sdp");
    await api.sendIceCandidate("call-id", { candidate: "candidate" });
    await api.iceCandidates("call-id", 1);
    await api.endCall("call-id");

    expect(fetchImpl.mock.calls[1][0]).toBe("https://bphone.example/api/capabilities");
    expect(fetchImpl.mock.calls[2][0]).toBe("https://bphone.example/api/capabilities/negotiate");
    expect(fetchImpl.mock.calls[3][0]).toBe("https://bphone.example/api/calls");
    expect(fetchImpl.mock.calls[4][0]).toBe("https://bphone.example/api/calls");
    expect(fetchImpl.mock.calls[4][1].body).toContain('"callType":"audio"');
    expect(fetchImpl.mock.calls[5][0]).toBe("https://bphone.example/api/calls/call-id/answer");
    expect(fetchImpl.mock.calls[5][1].body).toContain('"answerSdp":"answer-sdp"');
    expect(fetchImpl.mock.calls[6][0]).toBe("https://bphone.example/api/calls/call-id/candidates");
    expect(fetchImpl.mock.calls[7][0]).toBe("https://bphone.example/api/calls/call-id/candidates?after=1");
    expect(fetchImpl.mock.calls[8][0]).toBe("https://bphone.example/api/calls/call-id/end");
    expect(fetchImpl.mock.calls[8][1].headers.Authorization).toBe("Bearer call-token");
  });

  it("reports backend errors with their HTTP status", async () => {
    const api = new BPhoneApi("https://bphone.example", vi.fn().mockResolvedValue(
      jsonResponse(503, { error: "Maintenance" })
    ));
    await expect(api.health()).rejects.toEqual(expect.objectContaining({
      name: "BPhoneApiError",
      status: 503,
      message: "Maintenance"
    }));
    expect(BPhoneApiError).toBeDefined();
  });
});
