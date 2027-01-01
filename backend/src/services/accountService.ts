import bcrypt from "bcryptjs";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import jwt, { SignOptions } from "jsonwebtoken";
import type { SqliteDatabase } from "../database";
import { config } from "../config";

export interface Account {
  id: string;
  username: string;
  email: string;
  display_name: string | null;
  created_at: string;
}

export interface Session {
  id: string;
  account_id: string;
  refresh_token_hash: string;
  expires_at: string;
  revoked_at: string | null;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class AccountService {
  constructor(private db: SqliteDatabase) {}

  async register(username: string, email: string, password: string, displayName?: string) {
    const normalizedUsername = username.trim();
    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedUsername.length < 3) throw new Error("Username must be at least 3 characters");
    if (!/^[a-zA-Z0-9_.-]+$/.test(normalizedUsername)) throw new Error("Username contains invalid characters");
    if (password.length < 12) throw new Error("Password must be at least 12 characters");

    const passwordHash = await bcrypt.hash(password, 12);
    const id = randomUUID();
    try {
      this.db.prepare(`
        INSERT INTO accounts (id, username, email, password_hash, display_name)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, normalizedUsername, normalizedEmail, passwordHash, displayName?.trim() || normalizedUsername);
    } catch (error: unknown) {
      if (error instanceof Error && error.message.includes("UNIQUE")) {
        throw new Error("Username or email is already registered");
      }
      throw error;
    }
    return this.createSession(id);
  }

  async login(usernameOrEmail: string, password: string) {
    const identity = usernameOrEmail.trim();
    const account = this.db.prepare(`
      SELECT * FROM accounts
      WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE
    `).get(identity, identity.toLowerCase()) as (Account & { password_hash: string }) | undefined;

    if (!account || !(await bcrypt.compare(password, account.password_hash))) {
      throw new Error("Invalid credentials");
    }
    return this.createSession(account.id);
  }

  createSession(accountId: string) {
    const sessionId = randomUUID();
    const refreshToken = randomBytes(48).toString("base64url");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    this.db.prepare(`
      INSERT INTO sessions (id, account_id, refresh_token_hash, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(sessionId, accountId, hashToken(refreshToken), expiresAt);

    const account = this.getAccount(accountId);
    if (!account) throw new Error("Account not found");
    const accessToken = jwt.sign(
      { sub: accountId, sid: sessionId },
      config.jwtSecret,
      { expiresIn: config.jwtExpiresIn } as SignOptions
    );
    return { account, accessToken, refreshToken, expiresAt };
  }

  getAccount(accountId: string): Account | undefined {
    return this.db.prepare(`
      SELECT id, username, email, display_name, created_at
      FROM accounts WHERE id = ?
    `).get(accountId) as Account | undefined;
  }

  revokeSession(sessionId: string) {
    this.db.prepare(`
      UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP
      WHERE id = ? AND revoked_at IS NULL
    `).run(sessionId);
  }

  refreshSession(refreshToken: string) {
    const session = this.db.prepare(`
      SELECT * FROM sessions
      WHERE refresh_token_hash = ? AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP
    `).get(hashToken(refreshToken)) as Session | undefined;
    if (!session) throw new Error("Refresh session is invalid or expired");
    this.revokeSession(session.id);
    return this.createSession(session.account_id);
  }

  async requestRecovery(email: string) {
    const account = this.db.prepare(`
      SELECT id FROM accounts WHERE email = ? COLLATE NOCASE
    `).get(email.trim().toLowerCase()) as { id: string } | undefined;
    if (!account) return; // Do not disclose whether an account exists.

    const recoveryToken = randomBytes(32).toString("base64url");
    this.db.prepare(`
      UPDATE accounts
      SET recovery_token_hash = ?, recovery_expires_at = ?
      WHERE id = ?
    `).run(hashToken(recoveryToken), new Date(Date.now() + 60 * 60 * 1000).toISOString(), account.id);
    return recoveryToken;
  }

  async resetPassword(recoveryToken: string, newPassword: string) {
    if (newPassword.length < 12) throw new Error("Password must be at least 12 characters");
    const account = this.db.prepare(`
      SELECT id FROM accounts
      WHERE recovery_token_hash = ? AND recovery_expires_at > CURRENT_TIMESTAMP
    `).get(hashToken(recoveryToken)) as { id: string } | undefined;
    if (!account) throw new Error("Recovery token is invalid or expired");

    this.db.prepare(`
      UPDATE accounts
      SET password_hash = ?, recovery_token_hash = NULL, recovery_expires_at = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(await bcrypt.hash(newPassword, 12), account.id);
  }
}
