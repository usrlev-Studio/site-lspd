import { Router } from 'express';
import { requirePermission } from '../../authz/middleware.js';
import { hasPermission } from '../../authz/permissions.js';
import { actionLabel, latestAudit } from '../../models/audit.js';
import { absenceRoutes, pendingCount } from './absences.js';
import { announcementRoutes } from './announcements.js';
import { auditRoutes } from './audit.js';
import { defconRoutes } from './defcon.js';
import { pageRoutes } from './pages.js';
import { rankRoutes } from './ranks.js';
import { userRoutes } from './users.js';

const DASHBOARD_AUDIT_COUNT = 6;

// Les tâches suivantes branchent ici leurs routeurs ; chacun garde ses propres gardes de permission.
export function adminRoutes() {
  const router = Router();
  router.use('/admin', requirePermission('admin.access'));
  router.get('/admin', (req, res) => {
    const { db } = req.app.locals;
    const count = (sql) => db.prepare(sql).pluck().get();
    const stats = { agents: count('SELECT COUNT(*) FROM users WHERE active = 1'),
      announcements: count('SELECT COUNT(*) FROM announcements'), documents: count('SELECT COUNT(*) FROM pages') };
    // Le journal n'est montré qu'avec audit.view, et avec les mêmes règles que /admin/journal.
    const journal = hasPermission(req.user, 'audit.view')
      ? latestAudit(db, DASHBOARD_AUDIT_COUNT, { includeFounderCreate: req.user.staff_role === 'founder' }) : null;
    const pendingAbsences = hasPermission(req.user, 'absences.manage') ? pendingCount(db, req.user) : null;
    res.page('admin/dashboard', { title: 'Administration', wide: true, stats, journal, actionLabel, pendingAbsences });
  });
  router.use('/admin', announcementRoutes());
  router.use('/admin', pageRoutes());
  router.use('/admin', userRoutes());
  router.use('/admin', rankRoutes());
  router.use('/admin', auditRoutes());
  router.use('/admin', defconRoutes());
  router.use('/admin', absenceRoutes());
  return router;
}
