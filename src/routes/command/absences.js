import { Router } from 'express';
import { requirePermission } from '../../authz/middleware.js';
import { canManageUser } from '../../authz/permissions.js';
import { setFlash } from '../../auth/flash.js';
import { ABSENCE_MAX_DAYS, ABSENCE_REASON_MAX, addDays, decideAbsence, deleteAbsence, findAbsence, formatDay,
  listApprovedInRange, listForManagers, monthKey, monthLabel, parseMonth, planningRows, todayParis, updateAbsence,
  validateAbsence } from '../../models/absences.js';
import { logAudit } from '../../models/audit.js';
import { loadSessionUser } from '../../models/users.js';

const ID = /^[1-9][0-9]{0,9}$/;
const NOT_FOUND = { title: 'Page introuvable' };
const STATUS_LABELS = { pending: 'En attente', approved: 'Validée', refused: 'Refusée' };
const UPCOMING_DAYS = 30;

// Ligne de `listForManagers` : le propriétaire de l'absence est-il sous l'autorité de l'acteur ?
const handles = (actor, row) => canManageUser(actor, { id: row.user_id, staff_role: row.staff_role, rank_position: row.rank_position });

// Nombre de demandes en attente que l'acteur peut traiter (pastille du tableau de bord).
export const pendingCount = (db, actor) =>
  listForManagers(db, todayParis()).filter((a) => a.status === 'pending' && handles(actor, a)).length;

const auditDetails = (owner, absence) => `${owner.badge} : ${formatDay(absence.start_date)} → ${formatDay(absence.end_date)}`;

// Relit l'absence et son propriétaire ; hors autorité, inconnue ou invalide : undefined (même 404 partout).
function loadManaged(db, actor, rawId) {
  const absence = ID.test(rawId) ? findAbsence(db, Number(rawId)) : undefined;
  const owner = absence ? loadSessionUser(db, absence.user_id) : undefined;
  return owner && canManageUser(actor, owner) ? { absence, owner } : undefined;
}

function renderForm(res, { absence, owner, values, errors = {} }, status = 200) {
  res.page('command/absences/form', { title: 'Modifier l\'absence', absence, owner, values, errors, reasonMax: ABSENCE_REASON_MAX,
    maxDays: ABSENCE_MAX_DAYS }, status);
}

// Planning du mois (qui est absent, quand) : absences validées de tous les agents.
function renderPlanning(req, res) {
  const { db } = req.app.locals;
  const today = todayParis();
  const { year, month } = parseMonth(req.query.mois, today);
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const planning = planningRows(listApprovedInRange(db, `${prefix}-01`, `${prefix}-${lastDay}`), year, month, today);
  const tomorrow = addDays(today, 1);
  res.page('command/absences/planning', { title: 'Planning des absences', planning, monthName: monthLabel({ year, month }),
    prevMonth: monthKey({ year, month }, -1), nextMonth: monthKey({ year, month }, 1),
    absentToday: listApprovedInRange(db, today, today),
    upcoming: listApprovedInRange(db, tomorrow, addDays(today, UPCOMING_DAYS)).filter((a) => a.start_date >= tomorrow),
    formatDay });
}

export function absenceRoutes() {
  const router = Router();
  router.use('/absences', requirePermission('absences.manage'));

  router.get('/absences', (req, res) => {
    const rows = listForManagers(req.app.locals.db, todayParis()).filter((a) => handles(req.user, a))
      .map((a) => ({ ...a, statusLabel: STATUS_LABELS[a.status] }));
    res.page('command/absences/list', { title: 'Gestion des absences', pending: rows.filter((a) => a.status === 'pending'),
      decided: rows.filter((a) => a.status !== 'pending'), formatDay });
  });
  router.get('/absences/planning', renderPlanning);

  // Valider / refuser : seulement une demande en attente. Relecture dans la transaction.
  const decision = (path, status, auditAction, message) => router.post(`/absences/:id/${path}`, (req, res) => {
    const { db } = req.app.locals;
    const done = db.transaction(() => {
      const found = loadManaged(db, req.user, req.params.id);
      if (!found || found.absence.status !== 'pending') return false;
      decideAbsence(db, found.absence.id, status, req.user.id);
      logAudit(db, { actorId: req.user.id, action: auditAction, target: `absence:${found.absence.id}`,
        details: auditDetails(found.owner, found.absence), ip: req.ip });
      return true;
    })();
    if (!done) return res.page('errors/404', NOT_FOUND, 404);
    setFlash(req, 'success', message);
    return res.redirect('/commandement/absences');
  });
  decision('valider', 'approved', 'absence.approve', 'Absence validée.');
  decision('refuser', 'refused', 'absence.refuse', 'Absence refusée.');

  router.get('/absences/:id/modifier', (req, res) => {
    const found = loadManaged(req.app.locals.db, req.user, req.params.id);
    if (!found) return res.page('errors/404', NOT_FOUND, 404);
    const { absence } = found;
    return renderForm(res, { ...found, values: { start_date: absence.start_date, end_date: absence.end_date, reason: absence.reason } });
  });

  // Mêmes règles que la déclaration, sauf « début passé ». Tout est synchrone : validation et écriture dans la transaction.
  router.post('/absences/:id/modifier', (req, res) => {
    const { db } = req.app.locals;
    const outcome = db.transaction(() => {
      const found = loadManaged(db, req.user, req.params.id);
      if (!found) return { gone: true };
      const result = validateAbsence(db, { body: req.body, userId: found.absence.user_id, today: todayParis(),
        exceptId: found.absence.id, allowPastStart: true, own: false });
      if (!result.data) return { ...found, ...result };
      updateAbsence(db, found.absence.id, result.data);
      logAudit(db, { actorId: req.user.id, action: 'absence.update', target: `absence:${found.absence.id}`,
        details: auditDetails(found.owner, { start_date: result.data.start, end_date: result.data.end }), ip: req.ip });
      return { done: true };
    })();
    if (outcome.gone) return res.page('errors/404', NOT_FOUND, 404);
    if (!outcome.done) return renderForm(res, outcome, 400);
    setFlash(req, 'success', 'Absence modifiée.');
    return res.redirect('/commandement/absences');
  });

  router.post('/absences/:id/supprimer', (req, res) => {
    const { db } = req.app.locals;
    const done = db.transaction(() => {
      const found = loadManaged(db, req.user, req.params.id);
      if (!found) return false;
      deleteAbsence(db, found.absence.id);
      logAudit(db, { actorId: req.user.id, action: 'absence.delete', target: `absence:${found.absence.id}`,
        details: auditDetails(found.owner, found.absence), ip: req.ip });
      return true;
    })();
    if (!done) return res.page('errors/404', NOT_FOUND, 404);
    setFlash(req, 'success', 'Absence supprimée.');
    return res.redirect('/commandement/absences');
  });

  return router;
}
