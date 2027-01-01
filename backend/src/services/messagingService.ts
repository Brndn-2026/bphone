import { randomUUID } from "node:crypto";
import type { SqliteDatabase } from "../database";

interface AccountRow {
  id: string;
  username: string;
  display_name: string | null;
}

export class MessagingService {
  constructor(private readonly db: SqliteDatabase) {}

  listContacts(accountId: string) {
    return this.db.prepare(`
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
    `).all(accountId, accountId, accountId, accountId);
  }

  addContact(accountId: string, username: string) {
    const target = this.db.prepare(`
      SELECT id, username, display_name FROM accounts
      WHERE username = ? COLLATE NOCASE
    `).get(username.trim()) as AccountRow | undefined;
    if (!target) throw new Error("Account not found");
    if (target.id === accountId) throw new Error("You cannot add yourself as a contact");

    return this.db.transaction(() => {
      const current = this.db.prepare(`
        SELECT id, status FROM contacts WHERE from_account_id = ? AND to_account_id = ?
      `).get(accountId, target.id) as { id: string; status: string } | undefined;
      if (current) {
        if (current.status === "accepted") {
          return { id: current.id, contactAccountId: target.id, status: "accepted" };
        }
        throw new Error("Contact request already exists");
      }

      const incoming = this.db.prepare(`
        SELECT id, status FROM contacts WHERE from_account_id = ? AND to_account_id = ?
      `).get(target.id, accountId) as { id: string; status: string } | undefined;
      const status = incoming ? "accepted" : "pending";
      const id = randomUUID();
      this.db.prepare(`
        INSERT INTO contacts (id, from_account_id, to_account_id, status)
        VALUES (?, ?, ?, ?)
      `).run(id, accountId, target.id, status);

      if (incoming) {
        this.db.prepare(`
          UPDATE contacts SET status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = ?
        `).run(incoming.id);
      }
      return { id, contactAccountId: target.id, status };
    })();
  }

  acceptContact(accountId: string, contactId: string) {
    return this.db.transaction(() => {
      const request = this.db.prepare(`
        SELECT id, from_account_id, to_account_id
        FROM contacts WHERE id = ? AND to_account_id = ? AND status = 'pending'
      `).get(contactId, accountId) as {
        id: string;
        from_account_id: string;
        to_account_id: string;
      } | undefined;
      if (!request) throw new Error("Incoming contact request not found");

      this.db.prepare(`
        UPDATE contacts SET status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `).run(request.id);
      this.db.prepare(`
        INSERT INTO contacts (id, from_account_id, to_account_id, status)
        VALUES (?, ?, ?, 'accepted')
        ON CONFLICT(from_account_id, to_account_id)
        DO UPDATE SET status = 'accepted', updated_at = CURRENT_TIMESTAMP
      `).run(randomUUID(), request.to_account_id, request.from_account_id);
      return { accepted: true };
    })();
  }

  removeContact(accountId: string, contactId: string) {
    return this.db.transaction(() => {
      const contact = this.db.prepare(`
        SELECT from_account_id, to_account_id FROM contacts
        WHERE id = ? AND (from_account_id = ? OR to_account_id = ?)
      `).get(contactId, accountId, accountId) as {
        from_account_id: string;
        to_account_id: string;
      } | undefined;
      if (!contact) throw new Error("Contact not found");
      this.db.prepare(`
        DELETE FROM contacts
        WHERE (from_account_id = ? AND to_account_id = ?)
           OR (from_account_id = ? AND to_account_id = ?)
      `).run(
        contact.from_account_id,
        contact.to_account_id,
        contact.to_account_id,
        contact.from_account_id
      );
      return { removed: true };
    })();
  }

  listConversations(accountId: string) {
    return this.db.prepare(`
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
      ORDER BY (last_message_at IS NULL), last_message_at DESC, other.username COLLATE NOCASE
      LIMIT 200
    `).all(accountId, accountId, accountId, accountId, accountId);
  }

  sendMessage(senderId: string, recipientId: string, content: string) {
    this.requireAcceptedContact(senderId, recipientId);
    const messageId = randomUUID();
    this.db.prepare(`
      INSERT INTO messages (id, sender_account_id, recipient_account_id, content)
      VALUES (?, ?, ?, ?)
    `).run(messageId, senderId, recipientId, content.trim());
    return this.db.prepare(`
      SELECT id, sender_account_id, recipient_account_id, content, created_at, 'sent' AS delivery_status
      FROM messages WHERE id = ?
    `).get(messageId);
  }

  getConversation(accountId: string, contactAccountId: string) {
    this.requireAcceptedContact(accountId, contactAccountId);
    this.db.prepare(`
      UPDATE messages SET delivered_at = CURRENT_TIMESTAMP
      WHERE sender_account_id = ? AND recipient_account_id = ? AND delivered_at IS NULL
    `).run(contactAccountId, accountId);

    const messages = this.db.prepare(`
      SELECT * FROM (
        SELECT
          id, sender_account_id, recipient_account_id, content, created_at,
          CASE WHEN delivered_at IS NULL THEN 'sent' ELSE 'delivered' END AS delivery_status
        FROM messages
        WHERE (sender_account_id = ? AND recipient_account_id = ?)
           OR (sender_account_id = ? AND recipient_account_id = ?)
        ORDER BY created_at DESC, id DESC
        LIMIT 100
      )
      ORDER BY created_at ASC, id ASC
    `).all(accountId, contactAccountId, contactAccountId, accountId);
    return messages;
  }

  private requireAcceptedContact(accountId: string, contactAccountId: string) {
    if (accountId === contactAccountId) throw new Error("You cannot message yourself");
    const accepted = this.db.prepare(`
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
    `).get(accountId, contactAccountId);
    if (!accepted) throw new Error("You can only message accepted contacts");
  }
}
