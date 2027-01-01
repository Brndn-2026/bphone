import { randomBytes, createHash, randomUUID } from "node:crypto";
import type { SqliteDatabase } from "../database";

function hashCredential(credential: string) {
  return createHash("sha256").update(credential).digest("hex");
}

export class ServerService {
  constructor(private db: SqliteDatabase) {}

  register(name: string, publicKey: string, ownerAccountId?: string) {
    if (!name.trim()) throw new Error("Server name is required");
    if (!publicKey.trim()) throw new Error("Public key is required");
    const credential = randomBytes(32).toString("base64url");
    const id = randomUUID();
    this.db.prepare(`
      INSERT INTO servers (id, name, public_key, credential_hash, owner_account_id)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, name.trim(), publicKey.trim(), hashCredential(credential), ownerAccountId ?? null);
    return { id, credential, name: name.trim() };
  }

  authenticate(credential: string, allowPending = false) {
    const statusFilter = allowPending ? "status IN ('pending', 'active')" : "status = 'active'";
    return this.db.prepare(`
      SELECT id, name, public_key, status
      FROM servers WHERE credential_hash = ? AND ${statusFilter}
    `).get(hashCredential(credential)) as {
      id: string;
      name: string;
      public_key: string;
      status: string;
    } | undefined;
  }

  activate(serverId: string) {
    this.db.prepare("UPDATE servers SET status = 'active', last_seen_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(serverId);
  }

  heartbeat(serverId: string) {
    this.db.prepare("UPDATE servers SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ?").run(serverId);
  }
}
