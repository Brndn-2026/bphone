ALTER TABLE app_installations
  ADD COLUMN permissions TEXT NOT NULL DEFAULT '[]';
