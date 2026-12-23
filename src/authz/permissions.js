export const PERMISSIONS = ['admin.access', 'announcements.manage', 'pages.manage', 'users.manage', 'users.rank',
  'ranks.manage', 'audit.view', 'defcon.manage', 'absences.manage'];

// Nom affiché et rôle exact de chaque permission (formulaire et liste des grades).
export const PERMISSION_INFO = {
  'admin.access': { label: "Accès à l'administration",
    hint: "Ouvre le menu Administration, indispensable aux autres permissions de gestion (sauf le DEFCON, le changement de grade et le planning des absences, accessibles depuis l'espace agent). La double authentification est proposée à la connexion." },
  'announcements.manage': { label: 'Gérer les annonces',
    hint: 'Publier des annonces publiques ou internes ; modifier et supprimer les siennes et celles des agents de grade inférieur.' },
  'pages.manage': { label: 'Gérer les documents',
    hint: "Créer, modifier et supprimer les documents de l'espace agent (procédures, codes radio…) réservés à son grade ou en dessous." },
  'users.manage': { label: 'Gérer les comptes',
    hint: 'Créer des comptes agents ; modifier, désactiver et réinitialiser le mot de passe des agents de grade inférieur.' },
  'users.rank': { label: 'Changer le grade des agents',
    hint: "Depuis la page Hiérarchie, passer un agent de grade inférieur au sien à un autre grade inférieur au sien. Ne donne aucun autre droit sur les comptes." },
  'ranks.manage': { label: 'Gérer les grades',
    hint: 'Créer, renommer, déplacer et supprimer les grades inférieurs au sien, et leur donner les permissions que l\'on possède.' },
  'audit.view': { label: 'Consulter le journal',
    hint: "Voir l'historique des actions : connexions, échecs de connexion, changements sur les comptes, grades, annonces, absences…" },
  'defcon.manage': { label: 'Changer le niveau DEFCON',
    hint: "Depuis l'espace agent, modifier le niveau d'alerte et le message du bandeau affiché en haut de tout le site." },
  'absences.manage': { label: 'Gérer les absences',
    hint: 'Voir le planning des absences ; valider, refuser, modifier et supprimer les absences des agents de grade inférieur.' },
};

export const STAFF_LEVEL = { admin: 1_000_000, founder: 2_000_000 };

export function permissionsOf(user) {
  if (!user) return new Set();
  if (user.staff_role) return new Set(PERMISSIONS);
  return new Set((user.rank_permissions ?? []).filter((p) => PERMISSIONS.includes(p)));
}

export function hasPermission(user, perm) {
  return permissionsOf(user).has(perm);
}

export function authorityOf(user) {
  if (!user) return 0;
  return Math.max(STAFF_LEVEL[user.staff_role] ?? 0, user.rank_position ?? 0);
}

export function canManageUser(actor, target) {
  if (!actor || !target) return false;
  if (target.staff_role === 'founder' || target.id === actor.id) return false;
  if (target.staff_role === 'admin') return actor.staff_role === 'founder';
  return authorityOf(target) < authorityOf(actor);
}

export function canAssignRank(actor, rank) {
  if (!actor || !rank) return false;
  return rank.position < authorityOf(actor);
}

export const canManageRank = canAssignRank;

export function canGrantPermissions(actor, perms) {
  if (!actor || !Array.isArray(perms)) return false;
  const own = permissionsOf(actor);
  return perms.every((p) => PERMISSIONS.includes(p) && own.has(p));
}

export function canSetStaffRole(actor, target, role) {
  if (!actor || !target || actor.staff_role !== 'founder') return false;
  if (role !== null && role !== 'admin') return false;
  return target.staff_role !== 'founder' && target.id !== actor.id;
}

export function canReadPage(user, minRankPosition) {
  if (!user) return false;
  if (minRankPosition == null) return true;
  return authorityOf(user) >= minRankPosition;
}

export function canEditAnnouncement(actor, authorAuthority, authorId) {
  if (!hasPermission(actor, 'announcements.manage')) return false;
  return authorId === actor.id || authorAuthority < authorityOf(actor);
}
