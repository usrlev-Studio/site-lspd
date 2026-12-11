import { Router } from 'express';
import { requirePermission } from '../../authz/middleware.js';
import { actionLabel, auditPage } from '../../models/audit.js';

// Lecture seule : aucune route de modification ni de suppression.
export function auditRoutes() {
  const router = Router();
  router.get('/journal', requirePermission('audit.view'), (req, res) => {
    const pager = auditPage(req.app.locals.db, req.query.page, { includeFounderCreate: req.user.staff_role === 'founder' });
    res.page('admin/audit', { title: 'Journal d\'audit', pager, basePath: '/admin/journal', actionLabel });
  });
  return router;
}
