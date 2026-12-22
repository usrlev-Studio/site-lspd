CREATE TABLE ranks (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, position INTEGER NOT NULL UNIQUE,
  permissions TEXT NOT NULL DEFAULT '[]');
CREATE TABLE uploads (id TEXT PRIMARY KEY, filename TEXT NOT NULL UNIQUE,
  visibility TEXT NOT NULL CHECK (visibility IN ('public','agents')), uploaded_by INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  first_name TEXT NOT NULL, last_name TEXT NOT NULL, badge TEXT NOT NULL UNIQUE COLLATE NOCASE,
  rank_id INTEGER NOT NULL REFERENCES ranks(id), staff_role TEXT CHECK (staff_role IN ('founder','admin')),
  password_hash TEXT NOT NULL, must_change_password INTEGER NOT NULL DEFAULT 1,
  totp_secret_enc TEXT, totp_last_step INTEGER, active INTEGER NOT NULL DEFAULT 1,
  failed_logins INTEGER NOT NULL DEFAULT 0, locked_until INTEGER,
  photo_upload_id TEXT REFERENCES uploads(id), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE backup_codes (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL, used_at INTEGER);
CREATE TABLE sessions (id_hash TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('anon','pending_2fa','authenticated')), csrf_token TEXT NOT NULL,
  pending_totp_enc TEXT, flash TEXT, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL);
CREATE TABLE announcements (id INTEGER PRIMARY KEY, title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('annonce','info','actu')), body_md TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK (visibility IN ('public','agents')), image_upload_id TEXT REFERENCES uploads(id),
  author_id INTEGER NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE pages (id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, body_md TEXT NOT NULL,
  min_rank_id INTEGER REFERENCES ranks(id), sort_order INTEGER NOT NULL DEFAULT 0,
  updated_by INTEGER REFERENCES users(id), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY, actor_id INTEGER REFERENCES users(id), action TEXT NOT NULL,
  target TEXT, details TEXT, ip TEXT, created_at INTEGER NOT NULL);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_ann_vis_date ON announcements(visibility, created_at DESC);
CREATE INDEX idx_audit_date ON audit_log(created_at DESC, id DESC);
