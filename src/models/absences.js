// Absences et congés des agents. Dates au format 'YYYY-MM-DD' (jour calendaire, sans heure).
import { z } from 'zod';

export const ABSENCE_REASON_MAX = 200;
export const ABSENCE_MAX_DAYS = 90;
const ABSENCE_MAX_AHEAD_DAYS = 365;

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

export const addDays = (date, n) => new Date(Date.parse(date) + n * DAY_MS).toISOString().slice(0, 10);

// 'YYYY-MM-DD' → 'JJ/MM/AAAA'.
export const formatDay = (date) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

// 'YYYY-MM' du mois décalé de `delta` mois.
export const monthKey = ({ year, month }, delta = 0) =>
  new Date(Date.UTC(year, month - 1 + delta, 1)).toISOString().slice(0, 7);

const MONTH_LABEL = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const monthLabel = ({ year, month }) => MONTH_LABEL.format(new Date(Date.UTC(year, month - 1, 1)));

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
  db.prepare(`SELECT a.user_id, a.start_date, a.end_date, u.first_name, u.last_name, u.badge,
      r.name AS rank_name, r.position AS rank_position
    FROM absences a JOIN users u ON u.id = a.user_id JOIN ranks r ON r.id = u.rank_id
    WHERE a.status = 'approved' AND u.active = 1 AND a.start_date <= ? AND a.end_date >= ?
    ORDER BY r.position DESC, u.last_name, u.first_name, a.start_date`).all(to, from);

// Vue de gestion : demandes en attente (toutes dates) et décisions dont la fin n'est pas passée (agents actifs).
export const listForManagers = (db, today) =>
  db.prepare(`SELECT a.*, u.first_name, u.last_name, u.badge, u.staff_role, r.name AS rank_name, r.position AS rank_position
    FROM absences a JOIN users u ON u.id = a.user_id JOIN ranks r ON r.id = u.rank_id
    WHERE u.active = 1 AND (a.status = 'pending' OR a.end_date >= ?)
    ORDER BY (a.status = 'pending') DESC, a.start_date, a.id`).all(today);

export function decideAbsence(db, id, status, deciderId) {
  const now = Date.now();
  return db.prepare('UPDATE absences SET status = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?')
    .run(status, deciderId, now, now, id);
}

export const updateAbsence = (db, id, { start, end, reason }) =>
  db.prepare('UPDATE absences SET start_date = ?, end_date = ?, reason = ?, updated_at = ? WHERE id = ?')
    .run(start, end, reason, Date.now(), id);

export const deleteAbsence = (db, id) => db.prepare('DELETE FROM absences WHERE id = ?').run(id);

// Cellules du planning : une ligne par agent ayant une absence validée dans le mois. Les jours libres ont une
// cellule chacun, une absence est une barre (colspan) bornée au mois : chaque ligne couvre exactement les jours
// du mois. `today` ('YYYY-MM-DD') sert à repérer la colonne du jour.
export function planningRows(rows, year, month, today = '') {
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const last = first.slice(0, 8) + String(count).padStart(2, '0');
  const days = Array.from({ length: count }, (_, i) => {
    const dow = new Date(Date.UTC(year, month - 1, i + 1)).getUTCDay();
    return { day: i + 1, weekend: dow === 0 || dow === 6, today: first.slice(0, 8) + String(i + 1).padStart(2, '0') === today };
  });
  const byUser = new Map();
  for (const r of rows) {
    if (!byUser.has(r.user_id)) {
      byUser.set(r.user_id, { first_name: r.first_name, last_name: r.last_name, rank_name: r.rank_name, cells: [], next: 1 });
    }
    const agent = byUser.get(r.user_id);
    const from = r.start_date < first ? 1 : Number(r.start_date.slice(8, 10));
    const to = r.end_date > last ? count : Number(r.end_date.slice(8, 10));
    for (; agent.next < from; agent.next += 1) agent.cells.push({ ...days[agent.next - 1], bar: false });
    agent.cells.push({ bar: true, span: to - from + 1, label: `Absent du ${formatDay(r.start_date)} au ${formatDay(r.end_date)}` });
    agent.next = to + 1;
  }
  const agents = [...byUser.values()].map(({ next, ...agent }) => {
    for (let d = next; d <= count; d += 1) agent.cells.push({ ...days[d - 1], bar: false });
    return agent;
  });
  return { days, agents };
}

const isRealDate = (s) => { const t = Date.parse(`${s}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s; };
const DateField = (label) => z.string(`${label} est invalide.`)
  .regex(/^\d{4}-\d{2}-\d{2}$/, `${label} est invalide.`).refine(isRealDate, `${label} est invalide.`);
const AbsenceSchema = z.object({
  start_date: DateField('La date de début'),
  end_date: DateField('La date de fin'),
  // Une seule ligne : espaces repliés.
  reason: z.string('Le motif est obligatoire.').transform((s) => s.replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, 'Le motif est obligatoire.')
      .max(ABSENCE_REASON_MAX, `Le motif ne doit pas dépasser ${ABSENCE_REASON_MAX} caractères.`)),
});

// Validation commune du formulaire d'absence (déclaration agent et édition par un gestionnaire).
// `own` : formulaire rempli par l'agent lui-même (message de chevauchement à la 2e personne). Le début doit tomber
// dans les ABSENCE_MAX_AHEAD_DAYS jours à venir (agent comme gestionnaire).
// → { data: { start, end, reason } } ou { errors, values } (values : saisie à ré-afficher).
export function validateAbsence(db, { body, userId, today, exceptId = null, allowPastStart = false, own = true }) {
  const input = body ?? {};
  const parsed = AbsenceSchema.safeParse({ start_date: input.start_date, end_date: input.end_date, reason: input.reason ?? '' });
  const errors = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) errors[issue.path[0]] ??= issue.message;
  } else {
    const { start_date: start, end_date: end } = parsed.data;
    if (!allowPastStart && start < today) errors.start_date = 'La date de début ne peut pas être passée.';
    else if (start > addDays(today, ABSENCE_MAX_AHEAD_DAYS)) errors.start_date = 'La date de début doit être dans les 12 prochains mois.';
    if (end < start) errors.end_date = 'La date de fin doit être le même jour ou après la date de début.';
    else if (daysBetween(start, end) > ABSENCE_MAX_DAYS) {
      errors.end_date = `Une absence ne peut pas dépasser ${ABSENCE_MAX_DAYS} jours.`;
    } else if (!errors.start_date && hasOverlap(db, userId, start, end, exceptId)) {
      errors.end_date = own ? 'Vous avez déjà une absence sur ces dates.' : 'Une autre absence de cet agent couvre déjà ces dates.';
    }
  }
  if (!Object.keys(errors).length) {
    return { data: { start: parsed.data.start_date, end: parsed.data.end_date, reason: parsed.data.reason } };
  }
  const text = (v) => (typeof v === 'string' ? v : '');
  return { errors, values: { start_date: text(input.start_date), end_date: text(input.end_date), reason: text(input.reason) } };
}
