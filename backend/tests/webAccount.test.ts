import { afterEach, describe, expect, it } from "vitest";
import { AccountService } from "../src/services/accountService";
import { WebAccountService } from "../src/services/webAccountService";
import { createDatabase } from "../src/database";
import { createSqliteStorage } from "../src/storage";

describe("Supabase website account linking", () => {
  let raw: ReturnType<typeof createDatabase> | undefined;

  afterEach(() => {
    raw?.close();
    raw = undefined;
  });

  it("links verified website identities to existing phone accounts without changing phone login", async () => {
    raw = createDatabase(":memory:");
    const db = createSqliteStorage(raw);
    const phoneAccounts = new AccountService(db);
    const registered = await phoneAccounts.register(
      "player",
      "player@example.com",
      "A-secure-phone-password"
    );

    const webAccounts = new WebAccountService(db);
    const linked = await webAccounts.bootstrap({
      id: "c98b6381-f95f-4aa3-93ea-6dfcc876a301",
      email: "player@example.com",
      email_confirmed_at: new Date().toISOString()
    });

    expect(linked.id).toBe(registered.account.id);
    expect(linked.phonePasswordSet).toBe(true);
    expect((await phoneAccounts.login("player", "A-secure-phone-password")).account.id)
      .toBe(registered.account.id);
  });

  it("creates a website profile and lets its owner set a separate phone password", async () => {
    raw = createDatabase(":memory:");
    const db = createSqliteStorage(raw);
    const webAccounts = new WebAccountService(db);
    const account = await webAccounts.bootstrap({
      id: "61cfbe61-8628-4214-9f8d-4c060434f327",
      email: "new@example.com",
      email_confirmed_at: new Date().toISOString()
    }, "new-player");

    expect(account.phonePasswordSet).toBe(false);
    await webAccounts.setPhonePassword(account.id, "A-new-phone-password");
    const phoneLogin = await new AccountService(db).login("new-player", "A-new-phone-password");
    expect(phoneLogin.account.id).toBe(account.id);
    expect(Boolean((await webAccounts.getProfile(account.id))?.phone_password_set)).toBe(true);
  });

  it("refuses to link an unverified Supabase email", async () => {
    raw = createDatabase(":memory:");
    const webAccounts = new WebAccountService(createSqliteStorage(raw));
    await expect(webAccounts.bootstrap({
      id: "7b5cf81d-2188-4b72-8b60-b88a193702a3",
      email: "unverified@example.com",
      email_confirmed_at: null
    }, "unverified")).rejects.toMatchObject({ statusCode: 403 });
  });
});
