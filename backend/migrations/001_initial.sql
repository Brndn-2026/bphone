CREATE TABLE accounts (
  id UUID PRIMARY KEY,
  username TEXT NOT NULL,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT,
  recovery_token_hash TEXT,
  recovery_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX accounts_username_lower ON accounts (LOWER(username));
CREATE UNIQUE INDEX accounts_email_lower ON accounts (LOWER(email));

CREATE TABLE sessions (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_sessions_account ON sessions(account_id);

CREATE TABLE servers (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  public_key TEXT NOT NULL,
  credential_hash TEXT NOT NULL UNIQUE,
  owner_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE minecraft_identity_links (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  server_id UUID REFERENCES servers(id) ON DELETE CASCADE,
  minecraft_uuid UUID NOT NULL,
  minecraft_name TEXT NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(minecraft_uuid, server_id)
);
CREATE INDEX idx_identity_link_account ON minecraft_identity_links(account_id);

CREATE TABLE identity_link_challenges (
  id UUID PRIMARY KEY,
  server_id UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  minecraft_uuid UUID NOT NULL,
  minecraft_name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  claimed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_identity_challenge_expiry ON identity_link_challenges(expires_at, claimed_at);

CREATE TABLE audit_log (
  id UUID PRIMARY KEY,
  account_id UUID,
  server_id UUID,
  action TEXT NOT NULL,
  metadata TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_audit_account ON audit_log(account_id);
CREATE INDEX idx_audit_server ON audit_log(server_id);

CREATE TABLE contacts (
  id UUID PRIMARY KEY,
  from_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(from_account_id, to_account_id),
  CHECK (from_account_id <> to_account_id)
);
CREATE INDEX idx_contacts_to_status ON contacts(to_account_id, status);
CREATE INDEX idx_contacts_from_status ON contacts(from_account_id, status);

CREATE TABLE messages (
  id UUID PRIMARY KEY,
  sender_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  recipient_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  delivered_at TIMESTAMPTZ
);
CREATE INDEX idx_messages_conversation
  ON messages(sender_account_id, recipient_account_id, created_at, id);
CREATE INDEX idx_messages_recipient_delivery
  ON messages(recipient_account_id, delivered_at);

CREATE TABLE apps (
  id UUID PRIMARY KEY,
  developer_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  version TEXT NOT NULL,
  manifest TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  published_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX apps_slug_lower ON apps (LOWER(slug));
CREATE INDEX idx_apps_marketplace ON apps(status, published_at DESC);
CREATE INDEX idx_apps_developer ON apps(developer_account_id, updated_at DESC);

CREATE TABLE app_installations (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  app_id UUID NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  installed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (account_id, app_id)
);
CREATE INDEX idx_app_installations_app ON app_installations(app_id);

CREATE TABLE server_public_info (
  server_id UUID PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
  player_count INTEGER NOT NULL CHECK (player_count >= 0),
  max_players INTEGER NOT NULL CHECK (max_players >= 0),
  game_version TEXT NOT NULL,
  motd TEXT NOT NULL,
  worlds TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE client_capabilities (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  client_type TEXT NOT NULL,
  client_version TEXT NOT NULL,
  features TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (account_id, client_id)
);
CREATE INDEX idx_client_capabilities_account ON client_capabilities(account_id, updated_at DESC);

CREATE TABLE calls (
  id UUID PRIMARY KEY,
  caller_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  recipient_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  call_type TEXT NOT NULL CHECK (call_type IN ('audio', 'video')),
  status TEXT NOT NULL CHECK (status IN ('ringing', 'accepted', 'declined', 'ended', 'expired')),
  caller_client_id TEXT NOT NULL,
  offer_sdp TEXT NOT NULL,
  answer_sdp TEXT,
  negotiated_features TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  CHECK (caller_account_id <> recipient_account_id)
);
CREATE INDEX idx_calls_participants
  ON calls(caller_account_id, recipient_account_id, status, expires_at);

CREATE TABLE call_signals (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  call_id UUID NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  sender_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  signal_type TEXT NOT NULL CHECK (signal_type IN ('ice')),
  payload TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_call_signals_call_id ON call_signals(call_id, id);
