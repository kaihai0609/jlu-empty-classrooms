CREATE TABLE school_sessions (
  user_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  version TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);
