import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { PERMISSIONS, STAFF_LEVEL, permissionsOf, hasPermission, authorityOf, canManageAccount, canManageUser, canAssignRank,
  canSetStaffRole, canReadPage, canEditAnnouncement, isStaff, canCommand } from '../src/authz/permissions.js';
import { requirePermission } from '../src/authz/middleware.js';
import { makeApp, createTestUser, loginAs } from './helpers.js';

test('constantes de permissions et niveaux staff', () => {
  assert.deepEqual(PERMISSIONS, ['announcements.manage', 'pages.manage', 'users.manage', 'users.rank', 'audit.view',
    'defcon.manage', 'absences.manage']);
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
  assert.equal(hasPermission(undefined, 'audit.view'), false);
});

let nextId = 0;
const agent = (position, { staff_role = null, perms = [] } = {}) => ({ id: ++nextId, staff_role, rank_position: position,
  rank_permissions: perms });
const cadet = agent(1);
const sergeant = agent(5, { perms: ['users.manage'] });
const sergeant2 = agent(5);
const captain = agent(8);
const chief = agent(12, { perms: [...PERMISSIONS] });
const si = agent(13);
const admin = agent(1, { staff_role: 'admin' });
const admin2 = agent(1, { staff_role: 'admin' });
const founder = agent(1, { staff_role: 'founder' });

test('authorityOf : max(staff, grade), 0 sans utilisateur', () => {
  assert.equal(authorityOf(null), 0);
  assert.equal(authorityOf(undefined), 0);
  assert.equal(authorityOf(sergeant), 5);
  assert.equal(authorityOf(admin), 1_000_000);
  assert.equal(authorityOf(founder), 2_000_000);
  assert.equal(authorityOf({ staff_role: null }), 0);
  assert.equal(authorityOf({ staff_role: 'admin' }), 1_000_000);
});

test('Cadet sans permission', () => {
  assert.equal(permissionsOf(cadet).size, 0);
  assert.equal(canManageUser(cadet, cadet), false);
  assert.equal(canAssignRank(cadet, { position: 1 }), false);
});

test('canManageUser : table de cas', () => {
  assert.equal(canManageUser(sergeant, sergeant2), false);
  assert.equal(canManageUser(sergeant, captain), false);
  assert.equal(canManageUser(sergeant, cadet), true);
  assert.equal(canManageUser(chief, captain), true);
  assert.equal(canManageUser(chief, si), false);
  assert.equal(canManageUser(admin, si), true);
  assert.equal(canManageUser(admin, admin2), false);
  assert.equal(canManageUser(founder, admin), true);
  assert.equal(canManageUser(founder, founder), false);
  assert.equal(canManageUser(admin, founder), false);
  assert.equal(canManageUser(chief, founder), false);
  assert.equal(canManageUser(admin, admin), false);
  assert.equal(canManageUser(chief, { ...captain, id: chief.id }), false);
  assert.equal(canManageUser(null, cadet), false);
  assert.equal(canManageUser(chief, null), false);
});

test('canAssignRank : strictement sous l\'autorité', () => {
  assert.equal(canAssignRank(chief, { position: 11 }), true);
  assert.equal(canAssignRank(chief, { position: 12 }), false);
  assert.equal(canAssignRank(chief, { position: 13 }), false);
  assert.equal(canAssignRank(admin, { position: 13 }), true);
  assert.equal(canAssignRank(null, { position: 1 }), false);
});

test('pas d\'élévation : un grade ou un compte aux permissions que l\'acteur n\'a pas est hors de portée', () => {
  const manager = agent(8, { perms: ['users.manage'] });
  const planner = agent(3, { perms: ['absences.manage'] });
  assert.equal(canAssignRank(manager, { position: 3, permissions: ['absences.manage'] }), false);
  assert.equal(canAssignRank(manager, { position: 3, permissions: ['users.manage'] }), true);
  assert.equal(canManageAccount(manager, planner), false);
  assert.equal(canManageAccount(manager, cadet), true);
  assert.equal(canManageAccount(admin, planner), true);
});

test('isStaff / canCommand : Administration au staff, Commandement dès une permission', () => {
  assert.equal(isStaff(admin), true);
  assert.equal(isStaff(chief), false);
  assert.equal(isStaff(null), false);
  assert.equal(canCommand(admin), true);
  assert.equal(canCommand(sergeant), true);
  assert.equal(canCommand(cadet), false);
  assert.equal(canCommand(null), false);
  // Une ancienne permission retirée (admin.access, ranks.manage) n'ouvre plus rien.
  assert.equal(canCommand(agent(12, { perms: ['admin.access', 'ranks.manage'] })), false);
});

test('canSetStaffRole : fondateur uniquement', () => {
  assert.equal(canSetStaffRole(founder, cadet, 'admin'), true);
  assert.equal(canSetStaffRole(founder, admin, null), true);
  assert.equal(canSetStaffRole(founder, cadet, 'founder'), false);
  assert.equal(canSetStaffRole(founder, cadet, 'root'), false);
  assert.equal(canSetStaffRole(founder, founder, null), false);
  assert.equal(canSetStaffRole(founder, agent(1, { staff_role: 'founder' }), 'admin'), false);
  assert.equal(canSetStaffRole(admin, cadet, 'admin'), false);
  assert.equal(canSetStaffRole(chief, cadet, 'admin'), false);
  assert.equal(canSetStaffRole(null, cadet, 'admin'), false);
});

test('canReadPage', () => {
  const officer1 = agent(2);
  assert.equal(canReadPage(officer1, 1), true);
  assert.equal(canReadPage(officer1, 2), true);
  assert.equal(canReadPage(officer1, 5), false);
  assert.equal(canReadPage(admin, 13), true);
  assert.equal(canReadPage(cadet, null), true);
  assert.equal(canReadPage(null, null), false);
  assert.equal(canReadPage(undefined, 1), false);
});

test('canEditAnnouncement', () => {
  const manager = agent(8, { perms: ['announcements.manage'] });
  assert.equal(canEditAnnouncement(manager, 12, manager.id), true);
  assert.equal(canEditAnnouncement(manager, 7, 999), true);
  assert.equal(canEditAnnouncement(manager, 8, 999), false);
  assert.equal(canEditAnnouncement(manager, 12, 999), false);
  assert.equal(canEditAnnouncement(captain, 1, captain.id), false);
  assert.equal(canEditAnnouncement(captain, 1, 999), false);
  assert.equal(canEditAnnouncement(null, 1, 1), false);
});

test('requirePermission et res.locals.can (routes)', async () => {
  const { app, db } = makeApp({
    routes: (a) => {
      a.get('/t/perm', requirePermission('pages.manage'), (req, res) => res.send('ok'));
      a.get('/t/can', (req, res) => res.json({ pages: res.locals.can('pages.manage'), staff: res.locals.isStaff, command: res.locals.canCommand }));
    },
  });
  const anon = await request(app).get('/t/perm');
  assert.equal(anon.status, 302);
  assert.equal(anon.headers.location, '/connexion');
  assert.deepEqual((await request(app).get('/t/can')).body, { pages: false, staff: false, command: false });

  const low = await loginAs(app, await createTestUser(db, { rankName: 'Cadet' }));
  const denied = await low.get('/t/perm');
  assert.equal(denied.status, 403);
  assert.match(denied.text, /Accès refusé/);
  assert.deepEqual((await low.get('/t/can')).body, { pages: false, staff: false, command: false });

  db.prepare('UPDATE ranks SET permissions = ? WHERE name = ?').run('["pages.manage"]', 'Officer I');
  const ok = await loginAs(app, await createTestUser(db, { rankName: 'Officer I' }));
  const res = await ok.get('/t/perm');
  assert.equal(res.status, 200);
  assert.equal(res.text, 'ok');
  assert.deepEqual((await ok.get('/t/can')).body, { pages: true, staff: false, command: true });
});

test('requirePermission refuse une permission inconnue à la construction', () => {
  assert.throws(() => requirePermission('root'), /Permission inconnue/);
});
