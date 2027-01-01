import { randomUUID } from "node:crypto";
import type { DatabaseAdapter } from "../storage";

interface AccountRow {
  id: string;
  username: string;
  display_name: string | null;
}

export class MessagingService {
  constructor(private readonly db: DatabaseAdapter) {}

  listContacts(accountId: string) {
    return this.db.all(`
      SELECT
        c.id,
        other.id AS contact_account_id,
        other.username,
        other.display_name,
        c.status,
        CASE WHEN c.from_account_id = ? THEN 'outgoing' ELSE 'incoming' END AS direction
      FROM contacts c
      JOIN accounts other
        ON other.id = CASE WHEN c.from_account_id = ? THEN c.to_account_id ELSE c.from_account_id END
      WHERE c.from_account_id = ?
         OR (c.to_account_id = ? AND c.status = 'pending')
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT 200
    `, accountId, accountId, accountId, accountId);
  }

  async addContact(accountId: string, username: string) {
    const target = await this.db.get<AccountRow>(`
      SELECT id, username, display_name FROM accounts
      WHERE LOWER(username) = LOWER(?)
    `, username.trim());
    if (!target) throw new Error("Account not found");
    if (target.id === accountId) throw new Error("You cannot add yourself as a contact");

    return this.db.transaction(async () => {
      const current = await this.db.get<{ id: string; status: string }>(`
        SELECT id, status FROM contacts WHERE from_account_id = ? AND to_account_id = ?
      `, accountId, target.id);
      if (current) {
        if (current.status === "accepted") {
          return { id: current.id, contactAccountId: target.id, status: "accepted" };
        }
        throw new Error("Contact request already exists");
      }

      const incoming = await this.db.get<{ id: string; status: string }>(`
        SELECT id, status FROM contacts WHERE from_account_id = ? AND to_account_id = ?
      `, target.id, accountId);
      const status = incoming ? "accepted" : "pending";
      const id = randomUUID();
      await this.db.run(`
        INSERT INTO contacts (id, from_account_id, to_account_id, status)
        VALUES (?, ?, ?, ?)
      `, id, accountId, target.id, status);

      if (incoming) {
        await this.db.run(`
          UPDATE contacts SET status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = ?
        `, incoming.id);
      }
      return { id, contactAccountId: target.id, status };
    });
  }

  acceptContact(accountId: string, contactId: string) {
    return this.db.transaction(async () => {
      const request = await this.db.get<{
        id: string;
        from_account_id: string;
        to_account_id: string;
      }>(`
        SELECT id, from_account_id, to_account_id
        FROM contacts WHERE id = ? AND to_account_id = ? AND status = 'pending'
      `, contactId, accountId);
      if (!request) throw new Error("Incoming contact request not found");

      await this.db.run(`
        UPDATE contacts SET status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `, request.id);
      await this.db.run(`
        INSERT INTO contacts (id, from_account_id, to_account_id, status)
        VALUES (?, ?, ?, 'accepted')
        ON CONFLICT(from_account_id, to_account_id)
        DO UPDATE SET status = 'accepted', updated_at = CURRENT_TIMESTAMP
      `, randomUUID(), request.to_account_id, request.from_account_id);
      return { accepted: true };
    });
  }

  removeContact(accountId: string, contactId: string) {
    return this.db.transaction(async () => {
      const contact = await this.db.get<{
        from_account_id: string;
        to_account_id: string;
      }>(`
        SELECT from_account_id, to_account_id FROM contacts
        WHERE id = ? AND (from_account_id = ? OR to_account_id = ?)
      `, contactId, accountId, accountId);
      if (!contact) throw new Error("Contact not found");
      await this.db.run(`
        DELETE FROM contacts
        WHERE (from_account_id = ? AND to_account_id = ?)
           OR (from_account_id = ? AND to_account_id = ?)
      `,
        contact.from_account_id,
        contact.to_account_id,
        contact.to_account_id,
        contact.from_account_id
      );
      return { removed: true };
    });
  }

  listConversations(accountId: string) {
    return this.db.all(`
      SELECT
        other.id AS contact_account_id,
        other.username,
        other.display_name,
        (
          SELECT m.content FROM messages m
          WHERE (m.sender_account_id = ? AND m.recipient_account_id = other.id)
             OR (m.sender_account_id = other.id AND m.recipient_account_id = ?)
          ORDER BY m.created_at DESC, m.id DESC LIMIT 1
        ) AS last_message,
        (
          SELECT m.created_at FROM messages m
          WHERE (m.sender_account_id = ? AND m.recipient_account_id = other.id)
             OR (m.sender_account_id = other.id AND m.recipient_account_id = ?)
          ORDER BY m.created_at DESC, m.id DESC LIMIT 1
        ) AS last_message_at
      FROM contacts c
      JOIN accounts other ON other.id = c.to_account_id
      WHERE c.from_account_id = ? AND c.status = 'accepted'
      ORDER BY last_message_at DESC NULLS LAST, LOWER(other.username)
      LIMIT 200
    `, accountId, accountId, accountId, accountId, accountId);
  }

  async sendMessage(senderId: string, recipientId: string, content: string) {
    await this.requireAcceptedContact(senderId, recipientId);
    const messageId = randomUUID();
    await this.db.run(`
      INSERT INTO messages (id, sender_account_id, recipient_account_id, content)
      VALUES (?, ?, ?, ?)
    `, messageId, senderId, recipientId, content.trim());
    return this.db.get(`
      SELECT id, sender_account_id, recipient_account_id, content, created_at, 'sent' AS delivery_status
      FROM messages WHERE id = ?
    `, messageId);
  }

  async getConversation(accountId: string, contactAccountId: string) {
    await this.requireAcceptedContact(accountId, contactAccountId);
    await this.db.run(`
      UPDATE messages SET delivered_at = CURRENT_TIMESTAMP
      WHERE sender_account_id = ? AND recipient_account_id = ? AND delivered_at IS NULL
    `, contactAccountId, accountId);

    const messages = await this.db.all(`
      SELECT * FROM (
        SELECT
          id, sender_account_id, recipient_account_id, content, created_at,
          CASE WHEN delivered_at IS NULL THEN 'sent' ELSE 'delivered' END AS delivery_status
        FROM messages
        WHERE (sender_account_id = ? AND recipient_account_id = ?)
           OR (sender_account_id = ? AND recipient_account_id = ?)
        ORDER BY created_at DESC, id DESC
        LIMIT 100
      ) AS conversation_messages
      ORDER BY created_at ASC, id ASC
    `, accountId, contactAccountId, contactAccountId, accountId);
    return messages;
  }

  private async requireAcceptedContact(accountId: string, contactAccountId: string) {
    if (accountId === contactAccountId) throw new Error("You cannot message yourself");
    const accepted = await this.db.get(`
      SELECT 1
      FROM contacts first
      JOIN contacts reciprocal
        ON reciprocal.from_account_id = first.to_account_id
       AND reciprocal.to_account_id = first.from_account_id
       AND reciprocal.status = 'accepted'
      WHERE first.from_account_id = ?
        AND first.to_account_id = ?
        AND first.status = 'accepted'
      LIMIT 1
    `, accountId, contactAccountId);
    if (!accepted) throw new Error("You can only message accepted contacts");
  }
}
