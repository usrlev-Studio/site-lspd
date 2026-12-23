import { Router } from 'express';
import { requireCommand } from '../../authz/middleware.js';
import { hasPermission } from '../../authz/permissions.js';
import { actionLabel, latestAudit } from '../../models/audit.js';
import { absenceRoutes, pendingCount } from './absences.js';
import { announcementRoutes } from './announcements.js';
import { auditRoutes } from './audit.js';
import { defconRoutes } from './defcon.js';
import { pageRoutes } from './pages.js';
import { userRoutes } from './users.js';

const DASHBOARD_AUDIT_COUNT = 6;

// Commandement : agents dont le grade a au moins une permission (staff compris) ; chaque outil garde sa propre permission.
export function commandRoutes() {
  const router = Router();
  router.use('/commandement', requireCommand);
  router.get('/commandement', (req, res) => {
    const { db } = req.app.locals;
    // Le journal n'est montré qu'avec audit.view, et avec les mêmes règles que /commandement/journal.
    const journal = hasPermission(req.user, 'audit.view')
      ? latestAudit(db, DASHBOARD_AUDIT_COUNT, { includeFounderCreate: req.user.staff_role === 'founder' }) : null;
    const pendingAbsences = hasPermission(req.user, 'absences.manage') ? pendingCount(db, req.user) : null;
    res.page('command/dashboard', { title: 'Commandement', wide: true, journal, actionLabel, pendingAbsences });
  });
  for (const routes of [announcementRoutes, pageRoutes, userRoutes, auditRoutes, absenceRoutes, defconRoutes]) {
    router.use('/commandement', routes());
  }
  return router;
}
