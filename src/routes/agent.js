import { Router } from 'express';
import { requireAuth, requirePermission } from '../authz/middleware.js';
import { canAssignRank, canManageUser, canReadPage, hasPermission } from '../authz/permissions.js';
import { setFlash } from '../auth/flash.js';
import { takeWelcome } from '../auth/welcome.js';
import { destroyUserSessions } from '../auth/sessions.js';
import { ABSENCE_MAX_DAYS, ABSENCE_REASON_MAX, addDays, createAbsence, deleteAbsence, findAbsence, formatDay,
  listApprovedInRange, listOwnAbsences, monthKey, monthLabel, parseMonth, planningRows, todayParis,
  validateAbsence } from '../models/absences.js';
import { announcementPage, latestAnnouncements } from '../models/announcements.js';
import { logAudit } from '../models/audit.js';
import { findPageBySlug, listPages } from '../models/pages.js';
import { findRank, listRanks } from '../models/ranks.js';
import { listActiveUsersByRank, loadSessionUser, updateUser } from '../models/users.js';

const SLUG = /^[a-z0-9-]{1,90}$/;
const AGENT_NEWS_COUNT = 4;
const ID = /^[1-9][0-9]{0,9}$/;
const UPCOMING_DAYS = 30;
const STATUS_LABELS = { pending: 'En attente', approved: 'Validée', refused: 'Refusée' };

// Annulation par l'agent : sa demande en attente ; un fondateur peut aussi annuler une absence validée d'office.
const canCancel = (user, absence) => absence.status === 'pending' || (absence.status === 'approved' && user.staff_role === 'founder');

function renderPlanning(req, res) {
  const { db } = req.app.locals;
  const today = todayParis();
  const { year, month } = parseMonth(req.query.mois, today);
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const planning = planningRows(listApprovedInRange(db, `${prefix}-01`, `${prefix}-${lastDay}`), year, month, today);
  const tomorrow = addDays(today, 1);
  res.page('agent/absences', { title: 'Planning des absences', planning, monthName: monthLabel({ year, month }),
    prevMonth: monthKey({ year, month }, -1), nextMonth: monthKey({ year, month }, 1),
    absentToday: listApprovedInRange(db, today, today),
    upcoming: listApprovedInRange(db, tomorrow, addDays(today, UPCOMING_DAYS)).filter((a) => a.start_date >= tomorrow),
    formatDay });
}

function renderRequests(req, res, { values = { start_date: '', end_date: '', reason: '' }, errors = {} } = {}, status = 200) {
  const own = listOwnAbsences(req.app.locals.db, req.user.id)
    .map((a) => ({ ...a, statusLabel: STATUS_LABELS[a.status], cancellable: canCancel(req.user, a) }));
  res.page('agent/absence-requests', { title: 'Mes demandes d\'absence', own, values, errors, formatDay,
    reasonMax: ABSENCE_REASON_MAX, maxDays: ABSENCE_MAX_DAYS }, status);
}

// Données de l'accueil de l'espace agent, aussi affiché derrière la fenêtre d'activation 2FA.
export const agentHomeLocals = (db) => ({ wide: true, news: latestAnnouncements(db, 'all', AGENT_NEWS_COUNT) });

export function agentRoutes() {
  const router = Router();
  router.get('/agent', requireAuth, (req, res) => {
    res.page('agent/home', { title: 'Espace agent', ...agentHomeLocals(req.app.locals.db), welcome: takeWelcome(req, res) });
  });
  // Le rôle staff et l'email ne quittent jamais la requête : seules les colonnes d'affichage sont copiées.
  // Avec users.rank, les agents gérables reçoivent leur id et la liste des grades que l'on peut attribuer.
  router.get('/agent/hierarchie', requireAuth, (req, res) => {
    const { db } = req.app.locals;
    const allRanks = listRanks(db);
    const promoter = hasPermission(req.user, 'users.rank');
    const assignable = promoter ? allRanks.filter((r) => canAssignRank(req.user, r)).reverse()
      .map((r) => ({ id: r.id, name: r.name })) : [];
    const agents = listActiveUsersByRank(db).map((u) => ({ rank_id: u.rank_id, first_name: u.first_name,
      last_name: u.last_name, badge: u.badge, photo_upload_id: u.photo_upload_id, me: u.id === req.user.id,
      manage_id: assignable.length && canManageUser(req.user, u) ? u.id : null }));
    const ranks = allRanks.reverse().map((r) => ({ name: r.name, agents: agents.filter((a) => a.rank_id === r.id) }));
    res.page('agent/hierarchy', { title: 'Hiérarchie', ranks, assignable });
  });

  // Changement de grade seul (users.rank) : mêmes règles d'autorité que la gestion des comptes, revérifiées
  // dans la transaction ; les sessions de l'agent sont fermées pour que ses nouveaux droits s'appliquent.
  router.post('/agent/hierarchie/:id/grade', requirePermission('users.rank'), (req, res) => {
    const { db } = req.app.locals;
    const rankId = typeof req.body?.rank_id === 'string' && ID.test(req.body.rank_id) ? Number(req.body.rank_id) : null;
    if (!ID.test(req.params.id)) return res.page('errors/404', { title: 'Page introuvable' }, 404);
    const outcome = db.transaction(() => {
      const target = loadSessionUser(db, Number(req.params.id));
      if (!target || !target.active || !canManageUser(req.user, target)) return 'gone';
      const rank = rankId && findRank(db, rankId);
      if (!rank || !canAssignRank(req.user, rank)) return 'rank';
      if (rank.id === target.rank_id) return 'same';
      updateUser(db, target.id, { rank_id: rank.id });
      destroyUserSessions(db, target.id);
      logAudit(db, { actorId: req.user.id, action: 'user.rank_change', target: `user:${target.id}`,
        details: `${target.badge} : ${target.rank_name} → ${rank.name}`, ip: req.ip });
      return `${target.first_name} ${target.last_name} est maintenant ${rank.name}.`;
    })();
    if (outcome === 'gone') return res.page('errors/404', { title: 'Page introuvable' }, 404);
    if (outcome === 'rank') setFlash(req, 'error', 'Le grade est invalide ou supérieur à votre autorité.');
    else if (outcome === 'same') setFlash(req, 'error', 'Cet agent a déjà ce grade.');
    else setFlash(req, 'success', outcome);
    return res.redirect('/agent/hierarchie');
  });
  router.get('/agent/annonces', requireAuth, (req, res) => {
    const pager = announcementPage(req.app.locals.db, 'all', req.query.page);
    res.page('agent/announcements', { title: 'Annonces', pager, basePath: '/agent/annonces' });
  });
  router.get('/agent/documents', requireAuth, (req, res) => {
    const pages = listPages(req.app.locals.db).filter((p) => canReadPage(req.user, p.min_rank_position));
    res.page('agent/documents', { title: 'Documents', pages });
  });
  // Document inconnu ou illisible : même 404.
  router.get('/agent/documents/:slug', requireAuth, (req, res) => {
    const doc = SLUG.test(req.params.slug) ? findPageBySlug(req.app.locals.db, req.params.slug) : undefined;
    if (!doc || !canReadPage(req.user, doc.min_rank_position)) {
      return res.page('errors/404', { title: 'Page introuvable' }, 404);
    }
    return res.page('agent/document', { title: doc.title, doc });
  });
  router.get('/agent/absences', requireAuth, (req, res) => renderRequests(req, res));
  // Le planning (qui est absent, quand) est réservé aux gestionnaires des absences.
  router.get('/agent/absences/planning', requirePermission('absences.manage'), renderPlanning);
  router.post('/agent/absences', requireAuth, (req, res) => {
    const { db } = req.app.locals;
    const result = validateAbsence(db, { body: req.body, userId: req.user.id, today: todayParis() });
    if (!result.data) return renderRequests(req, res, result, 400);
    const isFounder = req.user.staff_role === 'founder';
    createAbsence(db, { userId: req.user.id, ...result.data, status: isFounder ? 'approved' : 'pending' });
    setFlash(req, 'success', isFounder ? 'Absence enregistrée.'
      : 'Demande d\'absence envoyée : elle sera examinée par la hiérarchie.');
    return res.redirect('/agent/absences');
  });
  // L'agent annule sa demande en attente ; un fondateur (absences validées d'office) peut aussi annuler une validée.
  // Tout autre cas : même 404.
  router.post('/agent/absences/:id/annuler', requireAuth, (req, res) => {
    const { db } = req.app.locals;
    const absence = ID.test(req.params.id) ? findAbsence(db, Number(req.params.id)) : undefined;
    if (!absence || absence.user_id !== req.user.id || !canCancel(req.user, absence)) {
      return res.page('errors/404', { title: 'Page introuvable' }, 404);
    }
    deleteAbsence(db, absence.id);
    setFlash(req, 'success', 'Demande annulée.');
    return res.redirect('/agent/absences');
  });
  return router;
}
