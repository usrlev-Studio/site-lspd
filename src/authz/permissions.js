export const PERMISSIONS = ['admin.access', 'announcements.manage', 'pages.manage', 'users.manage', 'ranks.manage',
  'audit.view', 'defcon.manage', 'absences.manage'];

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
