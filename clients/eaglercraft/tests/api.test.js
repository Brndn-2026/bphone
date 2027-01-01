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
