import { randomBytes, createHash, randomUUID } from "node:crypto";
import type { DatabaseAdapter } from "../storage";
import { AuditService } from "./auditService";

function hashCredential(credential: string) {
  return createHash("sha256").update(credential).digest("hex");
}

export class ServerService {
  private audit: AuditService;

  constructor(private db: DatabaseAdapter) {
    this.audit = new AuditService(db);
  }

  async register(name: string, publicKey: string, ownerAccountId?: string) {
    if (!name.trim()) throw new Error("Server name is required");
    if (!publicKey.trim()) throw new Error("Public key is required");
    const credential = randomBytes(32).toString("base64url");
    const id = randomUUID();
    await this.db.run(`
      INSERT INTO servers (id, name, public_key, credential_hash, owner_account_id)
      VALUES (?, ?, ?, ?, ?)
    `, id, name.trim(), publicKey.trim(), hashCredential(credential), ownerAccountId ?? null);
    await this.audit.record("server.registered", {
      accountId: ownerAccountId,
      serverId: id,
      metadata: { name: name.trim() }
    });
    return { id, credential, name: name.trim() };
  }

  authenticate(credential: string, allowPending = false) {
    const statusFilter = allowPending ? "status IN ('pending', 'active')" : "status = 'active'";
    return this.db.get<{
      id: string;
      name: string;
      public_key: string;
      status: string;
    }>(`
      SELECT id, name, public_key, status
      FROM servers WHERE credential_hash = ? AND ${statusFilter}
    `, hashCredential(credential));
  }

  async activate(serverId: string) {
    const result = await this.db.run(
      "UPDATE servers SET status = 'active', last_seen_at = CURRENT_TIMESTAMP WHERE id = ?",
      serverId
    );
    if (result.changes > 0) await this.audit.record("server.activated", { serverId });
  }

  async heartbeat(serverId: string) {
    const result = await this.db.run(
      "UPDATE servers SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ?",
      serverId
    );
    if (result.changes > 0) await this.audit.record("server.heartbeat", { serverId });
  }

  updatePublicInfo(serverId: string, info: {
    playerCount: number;
    maxPlayers: number;
    gameVersion: string;
    motd: string;
    worlds: string[];
  }) {
    return this.db.transaction(async () => {
      const server = await this.db.get(
        "SELECT id FROM servers WHERE id = ? AND status = 'active'",
        serverId
      );
      if (!server) return false;
      await this.db.run(`
        INSERT INTO server_public_info
          (server_id, player_count, max_players, game_version, motd, worlds, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(server_id) DO UPDATE SET
          player_count = excluded.player_count,
          max_players = excluded.max_players,
          game_version = excluded.game_version,
          motd = excluded.motd,
          worlds = excluded.worlds,
          updated_at = CURRENT_TIMESTAMP
      `,
        serverId,
        info.playerCount,
        info.maxPlayers,
        info.gameVersion,
        info.motd,
        JSON.stringify(info.worlds)
      );
      await this.audit.record("server.info.updated", { serverId });
      return true;
    });
  }

  async listPublicServers() {
    const rows = await this.db.all(`
      SELECT servers.id, servers.name, servers.last_seen_at,
             servers.allow_custom_app_installs, servers.allow_custom_app_publishing,
             server_public_info.player_count, server_public_info.max_players,
             server_public_info.game_version, server_public_info.motd,
             server_public_info.worlds, server_public_info.updated_at
      FROM servers
      LEFT JOIN server_public_info ON server_public_info.server_id = servers.id
      WHERE servers.status = 'active'
      ORDER BY LOWER(servers.name)
    `);
    return rows.map(row => this.deserializePublicInfo(row));
  }

  async getPublicInfo(serverId: string) {
    const row = await this.db.get(`
      SELECT servers.id, servers.name, servers.last_seen_at,
             servers.allow_custom_app_installs, servers.allow_custom_app_publishing,
             server_public_info.player_count, server_public_info.max_players,
             server_public_info.game_version, server_public_info.motd,
             server_public_info.worlds, server_public_info.updated_at
      FROM servers
      LEFT JOIN server_public_info ON server_public_info.server_id = servers.id
      WHERE servers.id = ? AND servers.status = 'active'
    `, serverId);
    return row ? this.deserializePublicInfo(row) : undefined;
  }

  listOwned(ownerAccountId: string) {
    return this.db.all(`
      SELECT id, name, status, last_seen_at, created_at,
             allow_custom_app_installs, allow_custom_app_publishing
      FROM servers WHERE owner_account_id = ?
      ORDER BY created_at DESC
    `, ownerAccountId);
  }

  async updateAppPolicy(ownerAccountId: string, serverId: string, policy: {
    allowCustomAppInstalls: boolean;
    allowCustomAppPublishing: boolean;
  }) {
    const result = await this.db.run(`
      UPDATE servers
      SET allow_custom_app_installs = ?, allow_custom_app_publishing = ?
      WHERE id = ? AND owner_account_id = ?
    `,
      policy.allowCustomAppInstalls,
      policy.allowCustomAppPublishing,
      serverId,
      ownerAccountId
    );
    if (result.changes === 0) return undefined;
    await this.audit.record("server.apps.policy_updated", {
      accountId: ownerAccountId,
      serverId,
      metadata: policy
    });
    const server = await this.db.get(`
      SELECT id, name, status, last_seen_at, created_at,
             allow_custom_app_installs, allow_custom_app_publishing
      FROM servers WHERE id = ? AND owner_account_id = ?
    `, serverId, ownerAccountId);
    return server;
  }

  private deserializePublicInfo(row: unknown) {
    const server = row as Record<string, unknown> & { worlds: string | null };
    return {
      ...server,
      worlds: server.worlds ? JSON.parse(server.worlds) : [],
      infoAvailable: server.player_count !== null
    };
  }
}
