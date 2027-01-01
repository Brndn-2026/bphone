import { randomUUID } from "node:crypto";
import type { DatabaseAdapter } from "../storage";
import { AuditService } from "./auditService";

export class CallServiceError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message);
    this.name = "CallServiceError";
  }
}

interface CallInput {
  recipientAccountId: string;
  clientId: string;
  callType: "audio" | "video";
  offerSdp: string;
}

export class CallService {
  private audit: AuditService;

  constructor(private db: DatabaseAdapter) {
    this.audit = new AuditService(db);
  }

  async registerCapabilities(accountId: string, client: {
    clientId: string;
    clientType: string;
    clientVersion: string;
    features: string[];
  }) {
    await this.db.run(`
      INSERT INTO client_capabilities
        (account_id, client_id, client_type, client_version, features, updated_at)
      VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(account_id, client_id) DO UPDATE SET
        client_type = excluded.client_type,
        client_version = excluded.client_version,
        features = excluded.features,
        updated_at = CURRENT_TIMESTAMP
    `,
      accountId,
      client.clientId,
      client.clientType,
      client.clientVersion,
      JSON.stringify([...new Set(client.features)])
    );
    await this.audit.record("client.capabilities.registered", {
      accountId,
      metadata: {
        clientId: client.clientId,
        clientType: client.clientType,
        features: [...new Set(client.features)]
      }
    });
    return { registered: true, clientId: client.clientId };
  }

  async negotiate(accountId: string, peerAccountId: string, clientId: string) {
    await this.requireContact(accountId, peerAccountId);
    const local = await this.db.get<{ features: string }>(`
      SELECT features FROM client_capabilities
      WHERE account_id = ? AND client_id = ?
    `, accountId, clientId);
    if (!local) throw new CallServiceError("Register client capabilities first", 409);

    const peerRows = await this.db.all<{ features: string }>(`
      SELECT features FROM client_capabilities
      WHERE account_id = ?
      ORDER BY updated_at DESC
    `, peerAccountId);
    const peerFeatures = new Set(peerRows.flatMap(row => JSON.parse(row.features) as string[]));
    const localFeatures = JSON.parse(local.features) as string[];
    return {
      peerAccountId,
      localClientId: clientId,
      features: localFeatures.filter(feature => peerFeatures.has(feature))
    };
  }

  async create(accountId: string, input: CallInput) {
    await this.requireContact(accountId, input.recipientAccountId);
    const negotiation = await this.negotiate(accountId, input.recipientAccountId, input.clientId);
    const requiredFeature = input.callType === "audio" ? "calls.audio" : "calls.video";
    if (!negotiation.features.includes("calls.signaling.v1")
        || !negotiation.features.includes(requiredFeature)) {
      throw new CallServiceError(`Both clients must support calls.signaling.v1 and ${requiredFeature}`, 409);
    }

    const id = randomUUID();
    const expiresAt = new Date(Date.now() + 60 * 1000).toISOString();
    await this.db.run(`
      INSERT INTO calls
        (id, caller_account_id, recipient_account_id, call_type, status, caller_client_id,
         offer_sdp, negotiated_features, expires_at)
      VALUES (?, ?, ?, ?, 'ringing', ?, ?, ?, ?)
    `,
      id,
      accountId,
      input.recipientAccountId,
      input.callType,
      input.clientId,
      input.offerSdp,
      JSON.stringify(negotiation.features),
      expiresAt
    );
    await this.audit.record("call.created", {
      accountId,
      metadata: { callId: id, callType: input.callType, recipientAccountId: input.recipientAccountId }
    });
    return this.getForParticipant(accountId, id);
  }

  async list(accountId: string) {
    await this.expireRingingCalls();
    const rows = await this.db.all(`
      SELECT calls.*, caller.username AS caller_username, recipient.username AS recipient_username
      FROM calls
      JOIN accounts AS caller ON caller.id = calls.caller_account_id
      JOIN accounts AS recipient ON recipient.id = calls.recipient_account_id
      WHERE (calls.caller_account_id = ? OR calls.recipient_account_id = ?)
        AND calls.status IN ('ringing', 'accepted')
        AND calls.expires_at > ?
      ORDER BY calls.created_at DESC
      LIMIT 50
    `, accountId, accountId, new Date().toISOString());
    return rows.map(row => this.deserializeCall(row));
  }

  async answer(
    accountId: string,
    callId: string,
    accepted: boolean,
    answerSdp?: string,
    clientId?: string
  ) {
    await this.expireRingingCalls();
    const call = await this.db.get<{ recipient_account_id: string }>(`
      SELECT recipient_account_id FROM calls WHERE id = ?
    `, callId);
    if (!call) throw new CallServiceError("Call not found", 404);
    if (call.recipient_account_id !== accountId) {
      throw new CallServiceError("Only the called account can answer this call", 403);
    }
    if (accepted) {
      const supported = await this.db.get<{ features: string }>(`
        SELECT features FROM client_capabilities
        WHERE account_id = ? AND client_id = ?
      `, accountId, clientId);
      if (!supported) throw new CallServiceError("Register client capabilities first", 409);
      const callType = await this.db.get<{ call_type: "audio" | "video" }>(
        "SELECT call_type FROM calls WHERE id = ?",
        callId
      );
      if (!callType) throw new CallServiceError("Call not found", 404);
      const features = JSON.parse(supported.features) as string[];
      const requiredFeature = callType.call_type === "audio" ? "calls.audio" : "calls.video";
      if (!features.includes("calls.signaling.v1") || !features.includes(requiredFeature)) {
        throw new CallServiceError(
          `This client does not support calls.signaling.v1 and ${requiredFeature}`,
          409
        );
      }
    }

    const result = accepted
      ? await this.db.run(`
          UPDATE calls SET status = 'accepted', answer_sdp = ?, updated_at = CURRENT_TIMESTAMP,
            expires_at = ?
          WHERE id = ? AND status = 'ringing'
        `, answerSdp, new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(), callId)
      : await this.db.run(`
          UPDATE calls SET status = 'declined', updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'ringing'
        `, callId);
    if (result.changes === 0) throw new CallServiceError("Call is no longer ringing", 409);
    await this.audit.record(accepted ? "call.accepted" : "call.declined", {
      accountId,
      metadata: { callId }
    });
    return this.getForParticipant(accountId, callId);
  }

  async addIceCandidate(accountId: string, callId: string, candidate: {
    candidate: string;
    sdpMid?: string;
    sdpMLineIndex?: number;
  }) {
    const call = await this.getForParticipant(accountId, callId);
    if (call.status !== "accepted") throw new CallServiceError("Call is not active", 409);
    const result = await this.db.get<{ id: string }>(`
      INSERT INTO call_signals (call_id, sender_account_id, signal_type, payload)
      VALUES (?, ?, 'ice', ?)
      RETURNING id
    `, callId, accountId, JSON.stringify(candidate));
    if (!result) throw new Error("Could not save ICE candidate");
    return { signalId: Number(result.id) };
  }

  async listIceCandidates(accountId: string, callId: string, afterId: number) {
    const call = await this.getForParticipant(accountId, callId);
    if (call.status !== "accepted") throw new CallServiceError("Call is not active", 409);
    const rows = await this.db.all<{
      id: number;
      sender_account_id: string;
      payload: string;
      created_at: string;
    }>(`
      SELECT id, sender_account_id, payload, created_at
      FROM call_signals
      WHERE call_id = ? AND id > ? AND sender_account_id != ?
      ORDER BY id ASC
      LIMIT 100
    `, callId, afterId, accountId);
    return rows.map((signal) => {
      return {
        id: Number(signal.id),
        senderAccountId: signal.sender_account_id,
        candidate: JSON.parse(signal.payload),
        createdAt: signal.created_at
      };
    });
  }

  async end(accountId: string, callId: string) {
    await this.getForParticipant(accountId, callId);
    const result = await this.db.run(`
      UPDATE calls SET status = 'ended', updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status IN ('ringing', 'accepted')
    `, callId);
    if (result.changes > 0) {
      await this.audit.record("call.ended", { accountId, metadata: { callId } });
    }
    return { ended: result.changes > 0 };
  }

  private async getForParticipant(accountId: string, callId: string) {
    await this.expireRingingCalls();
    const row = await this.db.get(`
      SELECT calls.*, caller.username AS caller_username, recipient.username AS recipient_username
      FROM calls
      JOIN accounts AS caller ON caller.id = calls.caller_account_id
      JOIN accounts AS recipient ON recipient.id = calls.recipient_account_id
      WHERE calls.id = ?
        AND (calls.caller_account_id = ? OR calls.recipient_account_id = ?)
    `, callId, accountId, accountId);
    if (!row) throw new CallServiceError("Call not found", 404);
    return this.deserializeCall(row);
  }

  private expireRingingCalls() {
    return this.db.transaction(async () => {
      const now = new Date().toISOString();
      const expired = await this.db.all<{ id: string; caller_account_id: string }>(`
        SELECT id, caller_account_id FROM calls
        WHERE status IN ('ringing', 'accepted')
          AND expires_at <= ?
      `, now);
      await this.db.run(`
        UPDATE calls SET status = 'expired', updated_at = CURRENT_TIMESTAMP
        WHERE status IN ('ringing', 'accepted')
          AND expires_at <= ?
      `, now);
      for (const call of expired) {
        await this.audit.record("call.expired", {
          accountId: call.caller_account_id,
          metadata: { callId: call.id }
        });
      }
    });
  }

  private async requireContact(accountId: string, peerAccountId: string) {
    if (accountId === peerAccountId) throw new CallServiceError("Cannot call yourself", 400);
    const contact = await this.db.get(`
      SELECT 1 FROM contacts
      WHERE status = 'accepted' AND (
        (from_account_id = ? AND to_account_id = ?)
        OR (from_account_id = ? AND to_account_id = ?)
      )
    `, accountId, peerAccountId, peerAccountId, accountId);
    if (!contact) throw new CallServiceError("Calls are limited to accepted contacts", 403);
  }

  private deserializeCall(row: unknown): Record<string, unknown> & {
    status: string;
    negotiated_features: string[];
  } {
    const call = row as Record<string, unknown> & {
      status: string;
      negotiated_features: string;
    };
    return {
      ...call,
      negotiated_features: JSON.parse(call.negotiated_features) as string[]
    };
  }
}
