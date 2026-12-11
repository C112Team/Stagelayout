-- One shared workspace, no accounts/projects: a single fixed row holds the whole app's saved state.
CREATE TABLE IF NOT EXISTS app_state (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
