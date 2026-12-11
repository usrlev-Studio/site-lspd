import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/index.js';
import { createUser, findUserByEmail, findUserById, loadSessionUser, updateUser, listUsers, listActiveUsersByRank } from '../src/models/users.js';
import { listRanks, findRank, findRankByName } from '../src/models/ranks.js';
import { auditPage, logAudit } from '../src/models/audit.js';

const mk = (db, n, extra = {}) => createUser(db, { email: `u${n}@lspd.gov`, first_name: 'A', last_name: `N${n}`,
  badge: `B${n}`, rank_id: findRankByName(db, 'Officer I').id, password_hash: 'h', ...extra });

test('ranks', () => {
  const db = openDb(':memory:');
  const r = listRanks(db);
  assert.equal(r.length, 13);
  assert.ok(Array.isArray(r[0].permissions));
  assert.ok(r[0].position < r[1].position);
  assert.equal(findRank(db, r[0].id).name, r[0].name);
  assert.equal(findRankByName(db, 'inconnu'), undefined);
});

test('users: création, lecture, session user', () => {
  const db = openDb(':memory:');
  const id = mk(db, 1);
  assert.equal(findUserByEmail(db, 'U1@LSPD.GOV').id, id);
  assert.equal(findUserById(db, id).badge, 'B1');
  const s = loadSessionUser(db, id);
  assert.equal(s.must_change_password, true);
  assert.equal(s.totp_enabled, false);
  assert.equal(s.active, true);
  assert.ok(Array.isArray(s.rank_permissions));
  assert.equal(s.rank_name, 'Officer I');
  assert.equal(s.staff_role, null);
  assert.equal(loadSessionUser(db, 999), undefined);
  updateUser(db, id, { active: 0, totp_secret_enc: 'x' });
  const s2 = loadSessionUser(db, id);
  assert.equal(s2.active, false);
  assert.equal(s2.totp_enabled, true);
  assert.throws(() => updateUser(db, id, { 'active=1;--': 1 }));
});

test('users: listes', () => {
  const db = openDb(':memory:');
  const a = mk(db, 1);
  mk(db, 2);
  updateUser(db, a, { active: 0 });
  assert.equal(listUsers(db).length, 2);
  assert.equal(listActiveUsersByRank(db).length, 1);
});

test('audit', () => {
  const db = openDb(':memory:');
  logAudit(db, { actorId: null, action: 'a1' });
  logAudit(db, { actorId: null, action: 'a2', target: 't', details: 'd', ip: '1.2.3.4' });
  const page = auditPage(db, '1', { includeFounderCreate: false });
  assert.deepEqual(page.items.map((e) => e.action), ['a2', 'a1']);
  assert.equal(page.items[0].target, 't');
  assert.equal(page.items[0].ip, '1.2.3.4');
});
