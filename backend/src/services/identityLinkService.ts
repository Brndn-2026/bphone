import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { DatabaseAdapter } from "../storage";
import { AuditService } from "./auditService";

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export class IdentityLinkError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message);
    this.name = "IdentityLinkError";
  }
}

export class IdentityLinkService {
  private audit: AuditService;

  constructor(private db: DatabaseAdapter) {
    this.audit = new AuditService(db);
  }

  async createChallenge(serverId: string, minecraftUuid: string, minecraftName: string) {
    const challenge = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const id = randomUUID();
    await this.db.transaction(async () => {
      await this.db.run(`
        INSERT INTO identity_link_challenges
          (id, server_id, minecraft_uuid, minecraft_name, token_hash, expires_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `, id, serverId, minecraftUuid, minecraftName, hashToken(challenge), expiresAt);
      await this.audit.record("minecraft.identity.challenge_created", {
        serverId,
        metadata: { minecraftUuid }
      });
    });
    return { challenge, expiresAt };
  }

  claimChallenge(accountId: string, challenge: string) {
    return this.db.transaction(async () => {
      const linkChallenge = await this.db.get<{
        id: string;
        server_id: string;
        minecraft_uuid: string;
        minecraft_name: string;
      }>(`
        SELECT id, server_id, minecraft_uuid, minecraft_name
        FROM identity_link_challenges
        WHERE token_hash = ? AND claimed_at IS NULL
          AND expires_at > ?
      `, hashToken(challenge), new Date().toISOString());
      if (!linkChallenge) {
        throw new IdentityLinkError("Identity challenge is invalid or expired", 400);
      }

      const existing = await this.db.get<{ id: string; account_id: string }>(`
        SELECT id, account_id FROM minecraft_identity_links
        WHERE minecraft_uuid = ? AND server_id = ?
      `, linkChallenge.minecraft_uuid, linkChallenge.server_id);
      if (existing && existing.account_id !== accountId) {
        throw new IdentityLinkError("Minecraft identity is already linked to another account", 409);
      }

      const identityId = existing?.id ?? randomUUID();
      if (!existing) {
        await this.db.run(`
          INSERT INTO minecraft_identity_links
            (id, account_id, server_id, minecraft_uuid, minecraft_name, verified_at)
          VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        `,
          identityId,
          accountId,
          linkChallenge.server_id,
          linkChallenge.minecraft_uuid,
          linkChallenge.minecraft_name
        );
      }

      const consumed = await this.db.run(`
        UPDATE identity_link_challenges SET claimed_at = CURRENT_TIMESTAMP
        WHERE id = ? AND claimed_at IS NULL
      `, linkChallenge.id);
      if (consumed.changes !== 1) {
        throw new IdentityLinkError("Identity challenge has already been claimed", 400);
      }

      await this.audit.record("minecraft.identity.linked", {
        accountId,
        serverId: linkChallenge.server_id,
        metadata: {
          minecraftUuid: linkChallenge.minecraft_uuid,
          minecraftName: linkChallenge.minecraft_name
        }
      });

      return this.getIdentity(identityId, accountId);
    });
  }

  listIdentities(accountId: string) {
    return this.db.all(`
      SELECT id, server_id, minecraft_uuid, minecraft_name, verified_at, created_at
      FROM minecraft_identity_links
      WHERE account_id = ?
      ORDER BY created_at DESC
    `, accountId);
  }

  async unlinkIdentity(accountId: string, identityId: string) {
    const identity = await this.db.get<{
      id: string;
      server_id: string | null;
      minecraft_uuid: string;
      minecraft_name: string;
    }>(`
      SELECT id, server_id, minecraft_uuid, minecraft_name
      FROM minecraft_identity_links
      WHERE id = ? AND account_id = ?
    `, identityId, accountId);
    if (!identity) throw new IdentityLinkError("Minecraft identity not found", 404);

    await this.db.transaction(async () => {
      await this.db.run("DELETE FROM minecraft_identity_links WHERE id = ? AND account_id = ?", identityId, accountId);
      await this.audit.record("minecraft.identity.unlinked", {
        accountId,
        serverId: identity.server_id ?? undefined,
        metadata: {
          minecraftUuid: identity.minecraft_uuid,
          minecraftName: identity.minecraft_name
        }
      });
    });
    return { removed: true };
  }

  private getIdentity(identityId: string, accountId: string) {
    return this.db.get(`
      SELECT id, server_id, minecraft_uuid, minecraft_name, verified_at, created_at
      FROM minecraft_identity_links
      WHERE id = ? AND account_id = ?
    `, identityId, accountId);
  }
}
