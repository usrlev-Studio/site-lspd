import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, SCHEMA_VERSION } from '../src/db/index.js';
import { createUser } from '../src/models/users.js';
import { findRankByName } from '../src/models/ranks.js';
import { todayParis, daysBetween, parseMonth, hasOverlap, createAbsence, findAbsence, listOwnAbsences,
  listApprovedInRange, listForManagers, decideAbsence, updateAbsence, deleteAbsence } from '../src/models/absences.js';
import { actionLabel } from '../src/models/audit.js';

let n = 0;
function addUser(db, { rankName = 'Cadet', active = 1 } = {}) {
  n += 1;
  const id = createUser(db, { email: `a${n}@lspd.test`, first_name: 'Agent', last_name: `Nom${n}`, badge: `B${n}`,
    rank_id: findRankByName(db, rankName).id, staff_role: null, password_hash: 'x', must_change_password: false });
  if (!active) db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(id);
  return id;
}

test('todayParis et daysBetween', () => {
  assert.equal(todayParis(new Date('2026-12-31T23:30:00Z')), '2027-01-01');
  assert.equal(todayParis(new Date('2026-06-15T10:00:00Z')), '2026-06-15');
  assert.equal(daysBetween('2026-12-30', '2027-01-02'), 4);
  assert.equal(daysBetween('2026-12-30', '2026-12-30'), 1);
});

test('parseMonth', () => {
  const today = '2026-12-22';
  assert.deepEqual(parseMonth('2027-02', today), { year: 2027, month: 2 });
  for (const bad of ['2026-13', '2026-00', 'abc', '9999-01', '1999-12', undefined, ['2027-01']]) {
    assert.deepEqual(parseMonth(bad, today), { year: 2026, month: 12 });
  }
});

test('migration : base neuve, aucun grade n\'a absences.manage', () => {
  const db = openDb(':memory:');
  assert.equal(SCHEMA_VERSION, 3);
  assert.equal(db.pragma('user_version', { simple: true }), SCHEMA_VERSION);
  for (const r of db.prepare('SELECT permissions FROM ranks').all()) {
    assert.ok(!JSON.parse(r.permissions).includes('absences.manage'));
  }
  db.close();
});

test('libellés d\'audit', () => {
  assert.equal(actionLabel('absence.approve'), 'Validation d\'absence');
  assert.equal(actionLabel('absence.refuse'), 'Refus d\'absence');
  assert.equal(actionLabel('absence.update'), 'Modification d\'absence');
  assert.equal(actionLabel('absence.delete'), 'Suppression d\'absence');
});

test('hasOverlap : pending/approved seulement, exceptId ignoré', () => {
  const db = openDb(':memory:');
  const u = addUser(db);
  const pending = createAbsence(db, { userId: u, start: '2027-01-10', end: '2027-01-12', reason: 'a', status: 'pending' });
  assert.equal(hasOverlap(db, u, '2027-01-12', '2027-01-20'), true);
  assert.equal(hasOverlap(db, u, '2027-01-01', '2027-01-10'), true);
  assert.equal(hasOverlap(db, u, '2027-01-13', '2027-01-20'), false);
  assert.equal(hasOverlap(db, u, '2027-01-10', '2027-01-12', pending), false);
  assert.equal(hasOverlap(db, addUser(db), '2027-01-10', '2027-01-12'), false);
  decideAbsence(db, pending, 'approved', u);
  assert.equal(hasOverlap(db, u, '2027-01-11', '2027-01-11'), true);
  decideAbsence(db, pending, 'refused', u);
  assert.equal(hasOverlap(db, u, '2027-01-11', '2027-01-11'), false);
  db.close();
});

test('CRUD, listOwnAbsences et décision', () => {
  const db = openDb(':memory:');
  const u = addUser(db);
  const a = createAbsence(db, { userId: u, start: '2027-01-01', end: '2027-01-02', reason: 'x', status: 'pending' });
  const b = createAbsence(db, { userId: u, start: '2027-03-01', end: '2027-03-02', reason: 'y', status: 'approved' });
  assert.equal(findAbsence(db, a).user_id, u);
  assert.equal(findAbsence(db, 9999), undefined);
  assert.deepEqual(listOwnAbsences(db, u).map((r) => r.id), [b, a]);
  decideAbsence(db, a, 'approved', u);
  const row = findAbsence(db, a);
  assert.equal(row.status, 'approved');
  assert.equal(row.decided_by, u);
  assert.ok(row.decided_at);
  updateAbsence(db, a, { start: '2027-01-05', end: '2027-01-06', reason: 'z' });
  assert.deepEqual([findAbsence(db, a).start_date, findAbsence(db, a).end_date, findAbsence(db, a).reason],
    ['2027-01-05', '2027-01-06', 'z']);
  deleteAbsence(db, a);
  assert.equal(findAbsence(db, a), undefined);
  assert.throws(() => createAbsence(db, { userId: u, start: '2027-01-05', end: '2027-01-01', reason: 'x', status: 'pending' }));
  db.close();
});

test('listApprovedInRange : approuvées, agents actifs, chevauchement, tri', () => {
  const db = openDb(':memory:');
  const low = addUser(db, { rankName: 'Cadet' });
  const high = addUser(db, { rankName: 'Captain' });
  const gone = addUser(db, { active: 0 });
  const mk = (userId, start, end, status) => createAbsence(db, { userId, start, end, reason: 'r', status });
  mk(low, '2027-01-10', '2027-01-12', 'approved');
  mk(high, '2026-12-30', '2027-01-02', 'approved');
  mk(low, '2027-01-15', '2027-01-16', 'pending');
  mk(low, '2027-01-17', '2027-01-18', 'refused');
  mk(gone, '2027-01-10', '2027-01-12', 'approved');
  mk(low, '2027-02-10', '2027-02-12', 'approved');
  const rows = listApprovedInRange(db, '2027-01-01', '2027-01-31');
  assert.deepEqual(rows.map((r) => r.user_id), [high, low]);
  assert.equal(rows[0].rank_name, 'Captain');
  assert.ok(rows[0].rank_position > rows[1].rank_position);
  assert.ok('first_name' in rows[0] && 'last_name' in rows[0] && 'badge' in rows[0]);
  db.close();
});

test('listForManagers : pending toujours, le reste tant que non terminé', () => {
  const db = openDb(':memory:');
  const u = addUser(db);
  const mk = (start, end, status) => createAbsence(db, { userId: u, start, end, reason: 'r', status });
  const oldPending = mk('2026-01-01', '2026-01-02', 'pending');
  const oldApproved = mk('2026-01-01', '2026-01-02', 'approved');
  const current = mk('2026-12-20', '2026-12-22', 'approved');
  const future = mk('2027-01-01', '2027-01-02', 'refused');
  const ids = listForManagers(db, '2026-12-22').map((r) => r.id);
  assert.ok(ids.includes(oldPending) && ids.includes(current) && ids.includes(future));
  assert.ok(!ids.includes(oldApproved));
  const row = listForManagers(db, '2026-12-22')[0];
  assert.ok('staff_role' in row && 'rank_position' in row && 'user_id' in row);
  db.close();
});
