import { randomUUID } from "node:crypto";
import type { DatabaseAdapter } from "../storage";

export interface AuditEvent {
  accountId?: string;
  serverId?: string;
  metadata?: Record<string, unknown>;
}

export class AuditService {
  constructor(private db: DatabaseAdapter) {}

  record(action: string, event: AuditEvent = {}) {
    return this.db.run(`
      INSERT INTO audit_log (id, account_id, server_id, action, metadata)
      VALUES (?, ?, ?, ?, ?)
    `,
      randomUUID(),
      event.accountId ?? null,
      event.serverId ?? null,
      action,
      event.metadata ? JSON.stringify(event.metadata) : null
    );
  }
}
