import { hasPermission } from './permissions.js';

export function requireAuth(req, res, next) {
  if (!req.user) return res.redirect('/connexion');
  return next();
}

const isOpenPath = (path) => path === '/deconnexion' || path.startsWith('/media/');

// Contraintes de compte (sessions authentifiées uniquement) : mot de passe temporaire à changer d'abord,
// puis 2FA obligatoire pour les comptes disposant de admin.access.
export function enforceAccountGates(req, res, next) {
  const { user } = req;
  if (!user || isOpenPath(req.path)) return next();
  if (user.must_change_password) {
    return req.path === '/compte/mot-de-passe' ? next() : res.redirect('/compte/mot-de-passe');
  }
  if (!user.totp_enabled && hasPermission(user, 'admin.access')) {
    return req.path === '/compte/2fa/activer' ? next() : res.redirect('/compte/2fa/activer');
  }
  return next();
}
