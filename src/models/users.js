const UPDATABLE = new Set(['email', 'first_name', 'last_name', 'badge', 'rank_id', 'staff_role', 'password_hash',
  'must_change_password', 'totp_secret_enc', 'totp_last_step', 'totp_prompt_skipped', 'active', 'failed_logins',
  'locked_until', 'photo_upload_id']);

export const findUserByEmail = (db, email) => db.prepare('SELECT * FROM users WHERE email = ?').get(email);
export const findUserByBadge = (db, badge) => db.prepare('SELECT id FROM users WHERE badge = ?').get(badge);
export const findUserById = (db, id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);

export function loadSessionUser(db, id) {
  const row = db.prepare(`SELECT u.id, u.email, u.first_name, u.last_name, u.badge, u.rank_id, r.name AS rank_name,
      r.position AS rank_position, r.permissions AS rank_permissions, u.staff_role, u.must_change_password,
      u.totp_secret_enc IS NOT NULL AS totp_enabled, u.totp_prompt_skipped, u.active, u.photo_upload_id
    FROM users u JOIN ranks r ON r.id = u.rank_id WHERE u.id = ?`).get(id);
  if (!row) return undefined;
  return { ...row, rank_permissions: JSON.parse(row.rank_permissions), must_change_password: !!row.must_change_password,
    totp_enabled: !!row.totp_enabled, totp_prompt_skipped: !!row.totp_prompt_skipped, active: !!row.active };
}

export function createUser(db, { email, first_name, last_name, badge, rank_id, staff_role = null, password_hash,
  must_change_password = true }) {
  const now = Date.now();
  return Number(db.prepare(`INSERT INTO users (email, first_name, last_name, badge, rank_id, staff_role, password_hash,
      must_change_password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(email, first_name, last_name, badge, rank_id, staff_role, password_hash, must_change_password ? 1 : 0, now, now)
    .lastInsertRowid);
}

export function updateUser(db, id, fields) {
  const keys = Object.keys(fields);
  for (const k of keys) if (!UPDATABLE.has(k)) throw new Error(`Champ utilisateur non modifiable : ${k}`);
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`).join(', ');
  db.prepare(`UPDATE users SET ${sets}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => fields[k]), Date.now(), id);
}

const LIST_SQL = `SELECT u.id, u.email, u.first_name, u.last_name, u.badge, u.rank_id, r.name AS rank_name,
    r.position AS rank_position, r.permissions AS rank_permissions, u.staff_role, u.active, u.photo_upload_id
  FROM users u JOIN ranks r ON r.id = u.rank_id`;

const withPermissions = (rows) => rows.map((r) => ({ ...r, rank_permissions: JSON.parse(r.rank_permissions) }));

export const listUsers = (db) => withPermissions(db.prepare(`${LIST_SQL} ORDER BY r.position DESC, u.last_name, u.first_name`).all());
export const listActiveUsersByRank = (db) =>
  withPermissions(db.prepare(`${LIST_SQL} WHERE u.active = 1 ORDER BY r.position DESC, u.last_name, u.first_name`).all());
