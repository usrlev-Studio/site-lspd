import { Router } from 'express';
import { requireAuth } from '../authz/middleware.js';

export function agentRoutes() {
  const router = Router();
  router.get('/agent', requireAuth, (req, res) => res.page('agent/home', { title: 'Espace agent' }));
  return router;
}
