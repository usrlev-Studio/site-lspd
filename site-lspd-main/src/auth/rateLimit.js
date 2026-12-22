import { rateLimit } from 'express-rate-limit';

// Limiteur par IP (mémoire). Une instance par application : aucun état partagé entre apps/tests.
export function createLimiter({ limit, windowMs = 15 * 60_000 }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => res.page('errors/429', { title: 'Trop de tentatives' }, 429),
  });
}
