import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { makeApp, createTestUser, loginAs, csrfFrom } from './helpers.js';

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

test('hiérarchie : la carte de l\'agent connecté, et elle seule, porte « Vous »', async () => {
  const { app, db } = makeApp();
  const other = await createTestUser(db, { rankName: 'Officer I' });
  setName(db, other.id, 'Autre', 'Agent', 'O2');
  const me = await createTestUser(db, { rankName: 'Officer I' });
  setName(db, me.id, 'Moi', 'Connecté', 'M1');
  const res = await (await loginAs(app, me)).get('/agent/hierarchie');
  assert.equal(res.text.match(/class="org-me"/g)?.length, 1);
  const card = res.text.slice(res.text.indexOf('org-card-me'));
  assert.ok(card.indexOf('Moi') < card.indexOf('</li>'));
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

// Changement de grade depuis la hiérarchie (permission users.rank seule, sans accès à l'administration).
const rankId = (db, name) => db.prepare('SELECT id FROM ranks WHERE name = ?').pluck().get(name);
const rankOf = (db, id) => db.prepare('SELECT r.name FROM users u JOIN ranks r ON r.id = u.rank_id WHERE u.id = ?').pluck().get(id);
const sessionsOf = (db, id) => db.prepare('SELECT COUNT(*) FROM sessions WHERE user_id = ?').pluck().get(id);
const grant = (db, name, perms) => db.prepare('UPDATE ranks SET permissions = ? WHERE name = ?').run(JSON.stringify(perms), name);

async function promoteSetup() {
  const { app, db } = makeApp();
  grant(db, 'Lieutenant', ['users.rank']);
  const lieutenant = await createTestUser(db, { rankName: 'Lieutenant' });
  const officer = await createTestUser(db, { rankName: 'Officer I' });
  const captain = await createTestUser(db, { rankName: 'Captain' });
  const peer = await createTestUser(db, { rankName: 'Lieutenant' });
  const agent = await loginAs(app, lieutenant);
  const page = await agent.get('/agent/hierarchie');
  const change = (id, body) => agent.post(`/agent/hierarchie/${id}/grade`).type('form')
    .send({ _csrf: csrfFrom(page), ...body });
  return { app, db, agent, page, change, lieutenant, officer, captain, peer };
}

test('grade : sans users.rank, aucun formulaire et changement refusé', async () => {
  const { app, db } = makeApp();
  const officer = await createTestUser(db, { rankName: 'Officer I' });
  const agent = await loginAs(app, await createTestUser(db, { rankName: 'Captain' }));
  const page = await agent.get('/agent/hierarchie');
  assert.doesNotMatch(page.text, /\/grade"/);
  assert.doesNotMatch((await agent.get('/agent')).text, /changer leur grade/);
  const res = await agent.post(`/agent/hierarchie/${officer.id}/grade`).type('form')
    .send({ _csrf: csrfFrom(page), rank_id: String(rankId(db, 'Sergeant I')) });
  assert.equal(res.status, 403);
  assert.equal(rankOf(db, officer.id), 'Officer I');
});

test('grade : formulaire seulement pour les agents inférieurs, grades proposés inférieurs au sien', async () => {
  const { db, agent, page, officer, captain, peer, lieutenant } = await promoteSetup();
  assert.match(page.text, new RegExp(`action="/agent/hierarchie/${officer.id}/grade"`));
  for (const u of [captain, peer, lieutenant]) assert.doesNotMatch(page.text, new RegExp(`/agent/hierarchie/${u.id}/grade`));
  assert.match(page.text, new RegExp(`<option value="${rankId(db, 'Sergeant II')}"`));
  assert.doesNotMatch(page.text, new RegExp(`<option value="${rankId(db, 'Lieutenant')}"`));
  assert.doesNotMatch(page.text, /href="\/admin/);
  assert.match((await agent.get('/agent')).text, /changer leur grade/);
});

test('grade : changement appliqué, journalisé, sessions de l\'agent fermées', async () => {
  const { app, db, agent, change, officer } = await promoteSetup();
  await loginAs(app, officer);
  assert.ok(sessionsOf(db, officer.id) >= 1);
  const res = await change(officer.id, { rank_id: String(rankId(db, 'Sergeant II')) });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/agent/hierarchie');
  assert.equal(rankOf(db, officer.id), 'Sergeant II');
  assert.equal(sessionsOf(db, officer.id), 0);
  const log = db.prepare("SELECT target, details FROM audit_log WHERE action = 'user.rank_change'").all();
  assert.equal(log.length, 1);
  assert.equal(log[0].target, `user:${officer.id}`);
  assert.match(log[0].details, /^T\d+ : Officer I → Sergeant II$/);
  assert.match((await agent.get('/agent/hierarchie')).text, /est maintenant Sergeant II/);
});

test('grade : refus hors autorité, grade trop haut, CSRF absent, agent inactif, même grade', async () => {
  const { db, agent, change, officer, captain, peer, lieutenant } = await promoteSetup();
  const sergeant = String(rankId(db, 'Sergeant I'));
  for (const u of [captain, peer, lieutenant]) assert.equal((await change(u.id, { rank_id: sergeant })).status, 404);
  assert.equal((await change(999999, { rank_id: sergeant })).status, 404);
  assert.equal((await change('abc', { rank_id: sergeant })).status, 404);

  for (const bad of [String(rankId(db, 'Lieutenant')), String(rankId(db, 'Captain')), '999999', 'x', undefined]) {
    const res = await change(officer.id, { rank_id: bad });
    assert.equal(res.status, 302);
    assert.equal(rankOf(db, officer.id), 'Officer I');
  }
  assert.match((await agent.get('/agent/hierarchie')).text, /supérieur à votre autorité/);

  const noCsrf = await agent.post(`/agent/hierarchie/${officer.id}/grade`).type('form').send({ rank_id: sergeant });
  assert.equal(noCsrf.status, 403);

  await change(officer.id, { rank_id: String(rankId(db, 'Officer I')) });
  assert.match((await agent.get('/agent/hierarchie')).text, /déjà ce grade/);

  db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(officer.id);
  assert.equal((await change(officer.id, { rank_id: sergeant })).status, 404);
  assert.equal(rankOf(db, officer.id), 'Officer I');
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'user.rank_change'").pluck().get(), 0);
});
