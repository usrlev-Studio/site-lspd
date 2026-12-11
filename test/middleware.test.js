import test from 'node:test';
import assert from 'node:assert/strict';
import { requireAnyPermission } from '../src/authz/middleware.js';

const run = (mw, user) => {
  const out = {};
  mw({ user }, { redirect: (u) => { out.redirect = u; }, page: (v, _d, s) => { out.page = [v, s]; } }, () => { out.next = true; });
  return out;
};

test('requireAnyPermission : nom inconnu refusé à la construction', () => {
  assert.throws(() => requireAnyPermission('pages.manage', 'nimporte.quoi'), /Permission inconnue/);
  assert.throws(() => requireAnyPermission(), /au moins une permission/);
});

test('requireAnyPermission : l\'une OU l\'autre suffit', () => {
  const mw = requireAnyPermission('announcements.manage', 'pages.manage');
  assert.equal(run(mw, { staff_role: null, rank_permissions: ['pages.manage'] }).next, true);
  assert.equal(run(mw, { staff_role: null, rank_permissions: ['announcements.manage'] }).next, true);
  assert.deepEqual(run(mw, { staff_role: null, rank_permissions: ['audit.view'] }).page, ['errors/403', 403]);
  assert.equal(run(mw, undefined).redirect, '/connexion');
});
