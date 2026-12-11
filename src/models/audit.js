export function logAudit(db, { actorId, action, target = null, details = null, ip = null }) {
  db.prepare('INSERT INTO audit_log (actor_id, action, target, details, ip, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(actorId, action, target, details, ip, Date.now());
}

export function listAudit(db, { limit, offset }) {
  return db.prepare(`SELECT a.*, u.email AS actor_email FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
    ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(limit, offset);
}
