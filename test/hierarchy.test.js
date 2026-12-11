import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { makeApp, createTestUser, loginAs } from './helpers.js';

const setName = (db, id, first, last, badge) =>
  db.prepare('UPDATE users SET first_name = ?, last_name = ?, badge = ? WHERE id = ?').run(first, last, badge, id);

test('hiérarchie : anonyme redirigé', async () => {
  const { app } = makeApp();
  assert.equal((await request(app).get('/agent/hierarchie')).status, 302);
});

test('hiérarchie : un Founder grade Officer I apparaît sous Officer I ; la page ne contient ni « founder » ni « admin »', async () => {
  const { app, db } = makeApp();
  const founder = await createTestUser(db, { rankName: 'Officer I', staff_role: 'founder' });
  setName(db, founder.id, 'Jean', 'Fondateur', 'F1');
  const adm = await createTestUser(db, { rankName: 'Officer I', staff_role: 'admin' });
  setName(db, adm.id, 'Paul', 'Staff', 'A1');
  const viewer = await loginAs(app, await createTestUser(db));
  const res = await viewer.get('/agent/hierarchie');
  assert.equal(res.status, 200);
  assert.match(res.text, /Jean/);
  assert.match(res.text, /Paul/);
  assert.match(res.text, /F1/);
  assert.doesNotMatch(res.text, /founder/i);
  assert.doesNotMatch(res.text, /admin/i);
  assert.doesNotMatch(res.text, /@lspd\.test/);
  const at = (t) => res.text.indexOf(t);
  assert.ok(at('>Officer I<') < at('Jean') && at('Jean') < at('>Cadet<'));
});

test('hiérarchie : grades du plus haut au plus bas, grade vide « Aucun agent », inactifs exclus', async () => {
  const { app, db } = makeApp();
  const gone = await createTestUser(db, { rankName: 'Captain' });
  setName(db, gone.id, 'Disparu', 'Inactif', 'X9');
  db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(gone.id);
  const viewer = await loginAs(app, await createTestUser(db));
  const res = await viewer.get('/agent/hierarchie');
  assert.doesNotMatch(res.text, /Disparu/);
  assert.match(res.text, /Aucun agent/);
  assert.ok(res.text.indexOf('Sécurité Intérieure') < res.text.indexOf('Captain'));
  assert.ok(res.text.indexOf('Captain') < res.text.indexOf('Cadet'));
});
