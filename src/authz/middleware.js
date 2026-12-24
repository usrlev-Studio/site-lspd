import { PERMISSIONS, canCommand, hasPermission, isStaff } from './permissions.js';

export function requireAuth(req, res, next) {
  if (!req.user) return res.redirect('/connexion');
  return next();
}

const isOpenPath = (path) => path === '/deconnexion' || path.startsWith('/media/');

// Contrainte de compte (sessions authentifiées uniquement) : un mot de passe temporaire doit être changé d'abord.
export function enforceAccountGates(req, res, next) {
  const { user } = req;
  if (!user || isOpenPath(req.path) || !user.must_change_password) return next();
  return req.path === '/compte/mot-de-passe' ? next() : res.redirect('/compte/mot-de-passe');
}

// La 2FA est proposée (non imposée) à la connexion des comptes qui ont accès au Commandement (staff compris)
// et ne l'ont pas, tant qu'ils n'ont pas choisi « Continuer sans 2FA ».
export const suggest2fa = (user) => !user.totp_enabled && !user.totp_prompt_skipped && canCommand(user);

// Garde d'un espace entier : connexion exigée, puis la condition d'accès, sinon 403.
const requireAccess = (allowed) => (req, res, next) => {
  if (!req.user) return res.redirect('/connexion');
  if (!allowed(req.user)) return res.page('errors/403', { title: 'Accès refusé' }, 403);
  return next();
};

export const requireStaff = requireAccess(isStaff);
export const requireCommand = requireAccess(canCommand);

function assertKnown(perms) {
  if (!perms.length) throw new Error('requireAnyPermission : au moins une permission');
  for (const perm of perms) if (!PERMISSIONS.includes(perm)) throw new Error(`Permission inconnue : ${perm}`);
}

// Autorise l'utilisateur qui détient au moins l'une des permissions.
export const requireAnyPermission = (...perms) => {
  assertKnown(perms);
  return (req, res, next) => {
    if (!req.user) return res.redirect('/connexion');
    if (!perms.some((perm) => hasPermission(req.user, perm))) return res.page('errors/403', { title: 'Accès refusé' }, 403);
    return next();
  };
};

export const requirePermission = (perm) => requireAnyPermission(perm);

// Expose can(perm) et l'accès aux deux espaces de gestion à toutes les vues (faux sans utilisateur).
export function exposePermissions(req, res, next) {
  res.locals.can = (perm) => hasPermission(req.user, perm);
  res.locals.isStaff = isStaff(req.user);
  res.locals.canCommand = canCommand(req.user);
  next();
}
