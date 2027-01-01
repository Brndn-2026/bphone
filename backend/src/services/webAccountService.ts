import bcrypt from "bcryptjs";
import { randomBytes, randomUUID } from "node:crypto";
import type { DatabaseAdapter } from "../storage";
import { isUniqueConstraintError } from "../storage";
import { AuditService } from "./auditService";

export class WebAccountError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message);
    this.name = "WebAccountError";
  }
}

interface WebAccount {
  id: string;
  username: string;
  email: string;
  display_name: string | null;
  created_at: string;
  phone_password_set: boolean | number;
}

export interface VerifiedSupabaseUser {
  id: string;
  email?: string;
  email_confirmed_at?: string | null;
}

export class WebAccountService {
  private readonly audit: AuditService;

  constructor(private readonly db: DatabaseAdapter) {
    this.audit = new AuditService(db);
  }

  async bootstrap(user: VerifiedSupabaseUser, requestedUsername?: string) {
    const email = user.email?.trim().toLowerCase();
    if (!email || !user.email_confirmed_at) {
      throw new WebAccountError("Verify your email with Supabase before linking a BPhone account.", 403);
    }

    const linked = await this.findBySupabaseId(user.id);
    if (linked) return this.format(linked);

    const existing = await this.db.get<WebAccount & { supabase_user_id: string | null }>(`
      SELECT id, username, email, display_name, created_at, phone_password_set, supabase_user_id
      FROM accounts WHERE LOWER(email) = LOWER(?)
    `, email);
    if (existing) {
      if (existing.supabase_user_id && existing.supabase_user_id !== user.id) {
        throw new WebAccountError("This email is already linked to another website account.", 409);
      }
      await this.db.run(`
        UPDATE accounts SET supabase_user_id = ?
        WHERE id = ? AND supabase_user_id IS NULL
      `, user.id, existing.id);
      const account = await this.findBySupabaseId(user.id);
      if (!account) throw new WebAccountError("Could not link the BPhone account.", 409);
      await this.audit.record("account.supabase_linked", { accountId: account.id });
      return this.format(account);
    }

    const username = this.validateUsername(requestedUsername);
    const id = randomUUID();
    const unusablePhonePassword = randomBytes(48).toString("base64url");
    try {
      await this.db.transaction(async () => {
        await this.db.run(`
          INSERT INTO accounts
            (id, username, email, password_hash, supabase_user_id, phone_password_set, display_name)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
          id,
          username,
          email,
          await bcrypt.hash(unusablePhonePassword, 12),
          user.id,
          false,
          username
        );
        await this.audit.record("account.registered", {
          accountId: id,
          metadata: { username, authProvider: "supabase" }
        });
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new WebAccountError("That username or email is already in use.", 409);
      }
      throw error;
    }

    const account = await this.findBySupabaseId(user.id);
    if (!account) throw new Error("New BPhone account could not be loaded");
    return this.format(account);
  }

  getProfile(accountId: string) {
    return this.db.get<WebAccount>(`
      SELECT id, username, email, display_name, created_at, phone_password_set
      FROM accounts WHERE id = ?
    `, accountId);
  }

  async updateProfile(accountId: string, username: string, displayName: string) {
    const normalizedUsername = this.validateUsername(username);
    try {
      await this.db.run(`
        UPDATE accounts SET username = ?, display_name = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `, normalizedUsername, displayName.trim() || normalizedUsername, accountId);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new WebAccountError("That username is already in use.", 409);
      }
      throw error;
    }
    await this.audit.record("account.profile.updated", { accountId });
    const account = await this.getProfile(accountId);
    if (!account) throw new Error("Updated BPhone profile could not be loaded");
    return this.format(account);
  }

  async setPhonePassword(accountId: string, password: string) {
    if (password.length < 12 || password.length > 128) {
      throw new WebAccountError("Phone password must be between 12 and 128 characters.", 400);
    }
    await this.db.run(`
      UPDATE accounts SET password_hash = ?, phone_password_set = TRUE, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `, await bcrypt.hash(password, 12), accountId);
    await this.audit.record("account.phone_password.set", { accountId });
  }

  private findBySupabaseId(supabaseUserId: string) {
    return this.db.get<WebAccount>(`
      SELECT id, username, email, display_name, created_at, phone_password_set
      FROM accounts WHERE supabase_user_id = ?
    `, supabaseUserId);
  }

  private validateUsername(username?: string) {
    const normalized = username?.trim() ?? "";
    if (normalized.length < 3 || normalized.length > 32 || !/^[a-zA-Z0-9_.-]+$/.test(normalized)) {
      throw new WebAccountError("Choose a 3-32 character username using letters, numbers, '.', '_' or '-'.", 400);
    }
    return normalized;
  }

  private format(account: WebAccount) {
    return {
      id: account.id,
      username: account.username,
      email: account.email,
      display_name: account.display_name,
      created_at: account.created_at,
      phonePasswordSet: Boolean(account.phone_password_set)
    };
  }
}
