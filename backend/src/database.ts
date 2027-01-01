import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export type SqliteDatabase = Database.Database;

export function createDatabase(databasePath = ":memory:"): SqliteDatabase {
  if (databasePath !== ":memory:") {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  }

  const db = new Database(databasePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      supabase_user_id TEXT UNIQUE,
      phone_password_set INTEGER NOT NULL DEFAULT 1,
      display_name TEXT,
      recovery_token_hash TEXT,
      recovery_expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      refresh_token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_refresh ON sessions(refresh_token_hash);

    CREATE TABLE IF NOT EXISTS minecraft_identity_links (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      server_id TEXT,
      minecraft_uuid TEXT NOT NULL,
      minecraft_name TEXT NOT NULL,
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(minecraft_uuid, server_id),
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS servers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      public_key TEXT NOT NULL,
      credential_hash TEXT NOT NULL UNIQUE,
      owner_account_id TEXT,
      allow_custom_app_installs INTEGER NOT NULL DEFAULT 0,
      allow_custom_app_publishing INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      last_seen_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (owner_account_id) REFERENCES accounts(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS identity_link_challenges (
      id TEXT PRIMARY KEY,
      server_id TEXT NOT NULL,
      minecraft_uuid TEXT NOT NULL,
      minecraft_name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      claimed_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_identity_challenge_expiry
      ON identity_link_challenges(expires_at, claimed_at);
    CREATE INDEX IF NOT EXISTS idx_identity_link_account
      ON minecraft_identity_links(account_id);

    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      account_id TEXT,
      server_id TEXT,
      action TEXT NOT NULL,
      metadata TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_audit_account ON audit_log(account_id);
    CREATE INDEX IF NOT EXISTS idx_audit_server ON audit_log(server_id);

    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY,
      from_account_id TEXT NOT NULL,
      to_account_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(from_account_id, to_account_id),
      CHECK (from_account_id != to_account_id),
      FOREIGN KEY (from_account_id) REFERENCES accounts(id) ON DELETE CASCADE,
      FOREIGN KEY (to_account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_contacts_to_status ON contacts(to_account_id, status);
    CREATE INDEX IF NOT EXISTS idx_contacts_from_status ON contacts(from_account_id, status);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      sender_account_id TEXT NOT NULL,
      recipient_account_id TEXT NOT NULL,
      content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 2000),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      delivered_at TEXT,
      FOREIGN KEY (sender_account_id) REFERENCES accounts(id) ON DELETE CASCADE,
      FOREIGN KEY (recipient_account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conversation
      ON messages(sender_account_id, recipient_account_id, created_at, id);
    CREATE INDEX IF NOT EXISTS idx_messages_recipient_delivery
      ON messages(recipient_account_id, delivered_at);

    CREATE TABLE IF NOT EXISTS apps (
      id TEXT PRIMARY KEY,
      developer_account_id TEXT NOT NULL,
      server_id TEXT,
      slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      version TEXT NOT NULL,
      manifest TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      published_at TEXT,
      FOREIGN KEY (developer_account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_apps_marketplace
      ON apps(status, published_at DESC);
    CREATE INDEX IF NOT EXISTS idx_apps_developer
      ON apps(developer_account_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS app_installations (
      account_id TEXT NOT NULL,
      app_id TEXT NOT NULL,
      permissions TEXT NOT NULL DEFAULT '[]',
      installed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (account_id, app_id),
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE,
      FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_app_installations_app
      ON app_installations(app_id);

    CREATE TABLE IF NOT EXISTS server_public_info (
      server_id TEXT PRIMARY KEY,
      player_count INTEGER NOT NULL CHECK (player_count >= 0),
      max_players INTEGER NOT NULL CHECK (max_players >= 0),
      game_version TEXT NOT NULL,
      motd TEXT NOT NULL,
      worlds TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS client_capabilities (
      account_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      client_type TEXT NOT NULL,
      client_version TEXT NOT NULL,
      features TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (account_id, client_id),
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_client_capabilities_account
      ON client_capabilities(account_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS calls (
      id TEXT PRIMARY KEY,
      caller_account_id TEXT NOT NULL,
      recipient_account_id TEXT NOT NULL,
      call_type TEXT NOT NULL CHECK (call_type IN ('audio', 'video')),
      status TEXT NOT NULL CHECK (status IN ('ringing', 'accepted', 'declined', 'ended', 'expired')),
      caller_client_id TEXT NOT NULL,
      offer_sdp TEXT NOT NULL,
      answer_sdp TEXT,
      negotiated_features TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (caller_account_id) REFERENCES accounts(id) ON DELETE CASCADE,
      FOREIGN KEY (recipient_account_id) REFERENCES accounts(id) ON DELETE CASCADE,
      CHECK (caller_account_id != recipient_account_id)
    );

    CREATE INDEX IF NOT EXISTS idx_calls_participants
      ON calls(caller_account_id, recipient_account_id, status, expires_at);

    CREATE TABLE IF NOT EXISTS call_signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      call_id TEXT NOT NULL,
      sender_account_id TEXT NOT NULL,
      signal_type TEXT NOT NULL CHECK (signal_type IN ('ice')),
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (call_id) REFERENCES calls(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_call_signals_call_id
      ON call_signals(call_id, id);
  `);
  ensureColumn(db, "accounts", "supabase_user_id", "TEXT");
  ensureColumn(db, "accounts", "phone_password_set", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "servers", "allow_custom_app_installs", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "servers", "allow_custom_app_publishing", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "apps", "server_id", "TEXT");
  ensureColumn(db, "app_installations", "permissions", "TEXT NOT NULL DEFAULT '[]'");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_supabase_user ON accounts(supabase_user_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_apps_server ON apps(server_id, status, published_at DESC)");
  return db;
}

function ensureColumn(db: Database.Database, table: string, column: string, definition: string) {
  const columns = db.pragma(`table_info(${table})`) as Array<{ name: string }>;
  if (!columns.some((entry) => entry.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
