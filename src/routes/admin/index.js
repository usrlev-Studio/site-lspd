import { Router } from 'express';
import { requirePermission } from '../../authz/middleware.js';
import { announcementRoutes } from './announcements.js';
import { auditRoutes } from './audit.js';
import { defconRoutes } from './defcon.js';
import { pageRoutes } from './pages.js';
import { rankRoutes } from './ranks.js';
import { userRoutes } from './users.js';

// Les tâches suivantes branchent ici leurs routeurs ; chacun garde ses propres gardes de permission.
export function adminRoutes() {
  const router = Router();
  router.use('/admin', requirePermission('admin.access'));
  router.get('/admin', (req, res) => res.page('admin/dashboard', { title: 'Administration' }));
  router.use('/admin', announcementRoutes());
  router.use('/admin', pageRoutes());
  router.use('/admin', userRoutes());
  router.use('/admin', rankRoutes());
  router.use('/admin', auditRoutes());
  router.use('/admin', defconRoutes());
  return router;
}
