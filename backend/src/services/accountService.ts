import bcrypt from "bcryptjs";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import jwt, { SignOptions } from "jsonwebtoken";
import type { DatabaseAdapter } from "../storage";
import { config } from "../config";
import { AuditService } from "./auditService";
import { isUniqueConstraintError } from "../storage";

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
  private audit: AuditService;

  constructor(private db: DatabaseAdapter) {
    this.audit = new AuditService(db);
  }

  async register(username: string, email: string, password: string, displayName?: string) {
    const normalizedUsername = username.trim();
    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedUsername.length < 3) throw new Error("Username must be at least 3 characters");
    if (!/^[a-zA-Z0-9_.-]+$/.test(normalizedUsername)) throw new Error("Username contains invalid characters");
    if (password.length < 12) throw new Error("Password must be at least 12 characters");

    const passwordHash = await bcrypt.hash(password, 12);
    const id = randomUUID();
    try {
      await this.db.run(`
        INSERT INTO accounts (id, username, email, password_hash, display_name)
        VALUES (?, ?, ?, ?, ?)
      `, id, normalizedUsername, normalizedEmail, passwordHash, displayName?.trim() || normalizedUsername);
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new Error("Username or email is already registered");
      }
      throw error;
    }
    await this.audit.record("account.registered", {
      accountId: id,
      metadata: { username: normalizedUsername }
    });
    return this.createSession(id);
  }

  async login(usernameOrEmail: string, password: string) {
    const identity = usernameOrEmail.trim();
    const account = await this.db.get<Account & { password_hash: string }>(`
      SELECT * FROM accounts
      WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)
    `, identity, identity);

    if (!account || !(await bcrypt.compare(password, account.password_hash))) {
      throw new Error("Invalid credentials");
    }
    await this.audit.record("account.login.succeeded", { accountId: account.id });
    return this.createSession(account.id);
  }

  async createSession(accountId: string) {
    const sessionId = randomUUID();
    const refreshToken = randomBytes(48).toString("base64url");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    await this.db.run(`
      INSERT INTO sessions (id, account_id, refresh_token_hash, expires_at)
      VALUES (?, ?, ?, ?)
    `, sessionId, accountId, hashToken(refreshToken), expiresAt);
    await this.audit.record("account.session.created", { accountId });

    const account = await this.getAccount(accountId);
    if (!account) throw new Error("Account not found");
    const accessToken = jwt.sign(
      { sub: accountId, sid: sessionId },
      config.jwtSecret,
      { expiresIn: config.jwtExpiresIn } as SignOptions
    );
    return { account, accessToken, refreshToken, expiresAt };
  }

  getAccount(accountId: string) {
    return this.db.get<Account>(`
      SELECT id, username, email, display_name, created_at
      FROM accounts WHERE id = ?
    `, accountId);
  }

  async revokeSession(sessionId: string) {
    const result = await this.db.run(`
      UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP
      WHERE id = ? AND revoked_at IS NULL
    `, sessionId);
    if (result.changes > 0) {
      const session = await this.db.get<{ account_id: string }>(
        "SELECT account_id FROM sessions WHERE id = ?",
        sessionId
      );
      if (session) await this.audit.record("account.session.revoked", { accountId: session.account_id });
    }
  }

  async refreshSession(refreshToken: string) {
    const session = await this.db.get<Session>(`
      SELECT * FROM sessions
      WHERE refresh_token_hash = ? AND revoked_at IS NULL AND expires_at > ?
    `, hashToken(refreshToken), new Date().toISOString());
    if (!session) throw new Error("Refresh session is invalid or expired");
    await this.revokeSession(session.id);
    return this.createSession(session.account_id);
  }

  async requestRecovery(email: string) {
    const account = await this.db.get<{ id: string }>(
      "SELECT id FROM accounts WHERE LOWER(email) = LOWER(?)",
      email.trim()
    );
    if (!account) return; // Do not disclose whether an account exists.

    const recoveryToken = randomBytes(32).toString("base64url");
    await this.db.run(`
      UPDATE accounts
      SET recovery_token_hash = ?, recovery_expires_at = ?
      WHERE id = ?
    `, hashToken(recoveryToken), new Date(Date.now() + 60 * 60 * 1000).toISOString(), account.id);
    await this.audit.record("account.password_recovery.requested", { accountId: account.id });
    return recoveryToken;
  }

  async resetPassword(recoveryToken: string, newPassword: string) {
    if (newPassword.length < 12) throw new Error("Password must be at least 12 characters");
    const account = await this.db.get<{ id: string }>(`
      SELECT id FROM accounts
      WHERE recovery_token_hash = ? AND recovery_expires_at > ?
    `, hashToken(recoveryToken), new Date().toISOString());
    if (!account) throw new Error("Recovery token is invalid or expired");

    await this.db.run(`
      UPDATE accounts
      SET password_hash = ?, recovery_token_hash = NULL, recovery_expires_at = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `, await bcrypt.hash(newPassword, 12), account.id);
    await this.audit.record("account.password.reset", { accountId: account.id });
  }
}
