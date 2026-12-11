export const PERMISSIONS = ['admin.access', 'announcements.manage', 'pages.manage', 'users.manage', 'ranks.manage',
  'audit.view'];

export const STAFF_LEVEL = { admin: 1_000_000, founder: 2_000_000 };

export function permissionsOf(user) {
  if (!user) return new Set();
  if (user.staff_role) return new Set(PERMISSIONS);
  return new Set((user.rank_permissions ?? []).filter((p) => PERMISSIONS.includes(p)));
}

export function hasPermission(user, perm) {
  return permissionsOf(user).has(perm);
}
