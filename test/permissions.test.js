import test from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSIONS, STAFF_LEVEL, permissionsOf, hasPermission } from '../src/authz/permissions.js';

test('constantes de permissions et niveaux staff', () => {
  assert.deepEqual(PERMISSIONS, ['admin.access', 'announcements.manage', 'pages.manage', 'users.manage',
    'ranks.manage', 'audit.view']);
  assert.deepEqual(STAFF_LEVEL, { admin: 1_000_000, founder: 2_000_000 });
});

test('un staff a toutes les permissions', () => {
  for (const role of ['admin', 'founder']) {
    assert.deepEqual([...permissionsOf({ staff_role: role, rank_permissions: [] })].sort(), [...PERMISSIONS].sort());
  }
});

test('un agent a les permissions de son grade, filtrées', () => {
  const user = { staff_role: null, rank_permissions: ['pages.manage', 'inconnue', 'audit.view'] };
  assert.deepEqual([...permissionsOf(user)].sort(), ['audit.view', 'pages.manage']);
  assert.equal(hasPermission(user, 'pages.manage'), true);
  assert.equal(hasPermission(user, 'users.manage'), false);
});

test('sans utilisateur ni permissions : aucune permission', () => {
  assert.equal(permissionsOf(null).size, 0);
  assert.equal(permissionsOf({ staff_role: null }).size, 0);
  assert.equal(hasPermission(undefined, 'admin.access'), false);
});
