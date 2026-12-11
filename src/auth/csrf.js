import { randomBytes, timingSafeEqual } from 'node:crypto';

export const newCsrfToken = () => randomBytes(32).toString('base64url');

function tokensMatch(expected, given) {
  if (typeof expected !== 'string' || typeof given !== 'string') return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

function originMatches(req) {
  const origin = req.get('origin');
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === req.get('host');
  } catch {
    return false;
  }
}

// Jeton synchronisé par session (valable pour plusieurs onglets) + contrôle de l'en-tête Origin.
export function csrfProtection(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const given = req.body?._csrf ?? req.get('x-csrf-token');
  if (!originMatches(req) || !req.session || !tokensMatch(req.session.csrfToken, given)) {
    return res.page('errors/403', { title: 'Accès refusé' }, 403);
  }
  return next();
}
