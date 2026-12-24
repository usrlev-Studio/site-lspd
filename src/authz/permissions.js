// Permissions attribuables à un grade : chacune ouvre un outil du Commandement. L'Administration (les grades et
// leurs permissions) est réservée au staff, qui a aussi toutes ces permissions.
export const PERMISSIONS = ['announcements.manage', 'pages.manage', 'users.manage', 'users.rank', 'audit.view',
  'defcon.manage', 'absences.manage'];

// Nom affiché et rôle exact de chaque permission (formulaire et liste des grades).
export const PERMISSION_INFO = {
  'announcements.manage': { label: 'Gérer les annonces',
    hint: 'Publier des annonces publiques ou internes ; modifier et supprimer les siennes et celles des agents de grade inférieur.' },
  'pages.manage': { label: 'Gérer les documents',
    hint: "Créer, modifier et supprimer les documents de l'espace agent (procédures, codes radio…) réservés à son grade ou en dessous." },
  'users.manage': { label: 'Gérer les comptes',
    hint: 'Créer des comptes agents ; modifier, désactiver et réinitialiser le mot de passe des agents de grade inférieur.' },
  'users.rank': { label: 'Changer le grade des agents',
    hint: "Depuis la page Hiérarchie, passer un agent de grade inférieur au sien à un autre grade inférieur au sien. Ne donne aucun autre droit sur les comptes." },
  'audit.view': { label: 'Consulter le journal',
    hint: "Voir l'historique des actions : connexions, échecs de connexion, changements sur les comptes, grades, annonces, absences…" },
  'defcon.manage': { label: 'Changer le niveau DEFCON',
    hint: "Modifier le niveau d'alerte et le message du bandeau affiché en haut de tout le site." },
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

// Administration : staff uniquement (admin ou fondateur).
export const isStaff = (user) => Boolean(user?.staff_role);

// Commandement : au moins une permission (le staff les a toutes).
export const canCommand = (user) => permissionsOf(user).size > 0;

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

// Personne ne peut donner, ni récupérer en prenant le contrôle d'un compte, une permission qu'il n'a pas.
const holdsAll = (actor, perms = []) => perms.filter((p) => PERMISSIONS.includes(p)).every((p) => hasPermission(actor, p));

// Gestion du compte lui-même (mot de passe, 2FA, email, grade) : autorité et permissions.
export const canManageAccount = (actor, target) => canManageUser(actor, target) && holdsAll(actor, target.rank_permissions);

export function canAssignRank(actor, rank) {
  if (!actor || !rank) return false;
  return rank.position < authorityOf(actor) && holdsAll(actor, rank.permissions);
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
