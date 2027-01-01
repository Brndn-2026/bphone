ALTER TABLE accounts
  ADD COLUMN supabase_user_id UUID UNIQUE,
  ADD COLUMN phone_password_set BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE servers
  ADD COLUMN allow_custom_app_installs BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN allow_custom_app_publishing BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE apps
  ADD COLUMN server_id UUID REFERENCES servers(id) ON DELETE CASCADE;

CREATE INDEX idx_apps_server ON apps(server_id, status, published_at DESC);
