// Absences et congés des agents. Dates au format 'YYYY-MM-DD' (jour calendaire, sans heure).
export const ABSENCE_REASON_MAX = 200;
export const ABSENCE_MAX_DAYS = 90;

const PARIS_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' });
const DAY_MS = 86_400_000;

// Date du jour à Paris, indépendante du fuseau du serveur.
export const todayParis = (now = new Date()) => PARIS_DATE.format(now);

// Nombre de jours, bornes incluses (même jour = 1).
export const daysBetween = (start, end) => Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS) + 1;

// `?mois=YYYY-MM` (année 2000–2100) ; toute autre valeur : le mois de `today`.
export function parseMonth(raw, today) {
  const m = typeof raw === 'string' ? /^(\d{4})-(\d{2})$/.exec(raw) : null;
  if (m && Number(m[1]) >= 2000 && Number(m[1]) <= 2100 && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
    return { year: Number(m[1]), month: Number(m[2]) };
  }
  return { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
}

// Chevauchement avec une absence en attente ou validée du même agent (les refusées ne comptent pas).
export const hasOverlap = (db, userId, start, end, exceptId = null) =>
  Boolean(db.prepare(`SELECT 1 FROM absences WHERE user_id = ? AND status IN ('pending', 'approved')
    AND start_date <= ? AND end_date >= ? AND (? IS NULL OR id <> ?)`).get(userId, end, start, exceptId, exceptId));

export function createAbsence(db, { userId, start, end, reason, status }) {
  const now = Date.now();
  return Number(db.prepare(`INSERT INTO absences (user_id, start_date, end_date, reason, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(userId, start, end, reason, status, now, now).lastInsertRowid);
}

export const findAbsence = (db, id) => db.prepare('SELECT * FROM absences WHERE id = ?').get(id);

export const listOwnAbsences = (db, userId) =>
  db.prepare('SELECT * FROM absences WHERE user_id = ? ORDER BY start_date DESC, id DESC').all(userId);

// Absences validées qui touchent [from, to], pour le planning (agents actifs uniquement).
export const listApprovedInRange = (db, from, to) =>
  db.prepare(`SELECT a.*, u.first_name, u.last_name, u.badge, r.name AS rank_name, r.position AS rank_position
    FROM absences a JOIN users u ON u.id = a.user_id JOIN ranks r ON r.id = u.rank_id
    WHERE a.status = 'approved' AND u.active = 1 AND a.start_date <= ? AND a.end_date >= ?
    ORDER BY r.position DESC, u.last_name, u.first_name, a.start_date`).all(to, from);

// Vue de gestion : demandes en attente (toutes dates) et décisions dont la fin n'est pas passée.
export const listForManagers = (db, today) =>
  db.prepare(`SELECT a.*, u.first_name, u.last_name, u.badge, u.staff_role, r.name AS rank_name, r.position AS rank_position
    FROM absences a JOIN users u ON u.id = a.user_id JOIN ranks r ON r.id = u.rank_id
    WHERE a.status = 'pending' OR a.end_date >= ?
    ORDER BY (a.status = 'pending') DESC, a.start_date, a.id`).all(today);

export const decideAbsence = (db, id, status, deciderId) =>
  db.prepare('UPDATE absences SET status = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?')
    .run(status, deciderId, Date.now(), Date.now(), id);

export const updateAbsence = (db, id, { start, end, reason }) =>
  db.prepare('UPDATE absences SET start_date = ?, end_date = ?, reason = ?, updated_at = ? WHERE id = ?')
    .run(start, end, reason, Date.now(), id);

export const deleteAbsence = (db, id) => db.prepare('DELETE FROM absences WHERE id = ?').run(id);
