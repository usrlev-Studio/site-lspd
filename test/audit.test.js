import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, createTestUser, loginAs, csrfFrom, enrollTotp } from './helpers.js';
import { logAudit } from '../src/models/audit.js';

async function actor(app, db, config, opts) {
  const user = await createTestUser(db, opts);
  const agent = await loginAs(app, user);
  enrollTotp(db, config, user.id);
  return { user, agent };
}

const chief = (app, db, config) => actor(app, db, config, { rankName: 'Chief of Police' });
const founder = (app, db, config) => actor(app, db, config, { staff_role: 'founder' });

async function createAnnouncement(agent, title) {
  const token = csrfFrom(await agent.get('/commandement/annonces/nouvelle'));
  return agent.post('/commandement/annonces/nouvelle').type('form')
    .send({ _csrf: token, title, kind: 'info', visibility: 'public', body_md: 'Corps' });
}

test('sans audit.view : 403', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { rankName: 'Cadet' });
  assert.equal((await agent.get('/commandement/journal')).status, 403);
});

test('après création d\'une annonce, l\'entrée apparaît avec le nom de l\'auteur', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await chief(app, db, config);
  assert.equal((await createAnnouncement(agent, 'Réunion')).status, 302);
  const res = await agent.get('/commandement/journal');
  assert.equal(res.status, 200);
  assert.match(res.text, /Agent Test\d+/);
  assert.match(res.text, /Création d(&#39;|')annonce/);
  assert.match(res.text, /announcement:\d+/);
});

test('action d\'un Founder : ni « founder » ni « admin » comme rôle', async () => {
  const { app, db, config } = makeApp();
  const f = await founder(app, db, config);
  await createAnnouncement(f.agent, 'Annonce Founder');
  const viewer = await chief(app, db, config);
  const res = await viewer.agent.get('/commandement/journal');
  assert.equal(res.status, 200);
  assert.match(res.text, /Agent Test\d+/);
  assert.match(res.text, /Création d(&#39;|')annonce/);
  assert.doesNotMatch(res.text, /founder/i);
  assert.doesNotMatch(res.text, /<td[^>]*>\s*(admin|founder)\s*<\/td>/i);
});

test('POST/PUT/DELETE /commandement/journal : 404', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await chief(app, db, config);
  const token = csrfFrom(await agent.get('/commandement/journal'));
  assert.equal((await agent.post('/commandement/journal').type('form').send({ _csrf: token })).status, 404);
  assert.equal((await agent.put('/commandement/journal').set('x-csrf-token', token)).status, 404);
  assert.equal((await agent.delete('/commandement/journal').set('x-csrf-token', token)).status, 404);
});

test('founder.create : masqué pour un non-Founder, visible pour le Founder', async () => {
  const { app, db, config } = makeApp();
  const f = await founder(app, db, config);
  logAudit(db, { actorId: f.user.id, action: 'founder.create', target: 'secret-founder@lspd.test', ip: '1.1.1.1' });
  const viewer = await chief(app, db, config);
  const hidden = await viewer.agent.get('/commandement/journal');
  assert.doesNotMatch(hidden.text, /secret-founder@lspd\.test/);
  const shown = await f.agent.get('/commandement/journal');
  assert.match(shown.text, /secret-founder@lspd\.test/);
  assert.match(shown.text, /Création de compte/);
});

test('acteur absent : « — » ; action inconnue : code brut', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await chief(app, db, config);
  logAudit(db, { actorId: null, action: 'auth.login_failed', target: 'x@y.z', ip: '9.9.9.9' });
  logAudit(db, { actorId: null, action: 'mystere.action', ip: '8.8.8.8' });
  const res = await agent.get('/commandement/journal');
  assert.match(res.text, /Échec de connexion/);
  assert.match(res.text, /mystere\.action/);
  assert.match(res.text, /<td[^>]*>—<\/td>/);
  assert.match(res.text, /9\.9\.9\.9/);
});

test('pagination : 50 par page, page 2 existe, page invalide → page 1', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await chief(app, db, config);
  const base = db.prepare('SELECT COUNT(*) c FROM audit_log').get().c;
  for (let i = 0; i < 60 - base; i += 1) logAudit(db, { actorId: null, action: 'auth.login_failed', target: `t${i}` });
  const p1 = await agent.get('/commandement/journal');
  assert.equal((p1.text.match(/<tr class="audit-row"/g) ?? []).length, 50);
  assert.match(p1.text, /\/commandement\/journal\?page=2/);
  const p2 = await agent.get('/commandement/journal?page=2');
  assert.equal((p2.text.match(/<tr class="audit-row"/g) ?? []).length, 10);
  const bad = await agent.get('/commandement/journal?page=abc');
  assert.equal((bad.text.match(/<tr class="audit-row"/g) ?? []).length, 50);
  assert.match(bad.text, /Page 1/);
});

test('horodatage affiché à l\'heure de Paris, quel que soit le fuseau du processus', () => {
  const { app } = makeApp();
  const ts = Date.UTC(2026, 0, 1, 23, 30);
  assert.equal(app.locals.formatDateTime(ts), '02/01/2026 00:30:00');
  assert.equal(app.locals.formatDate(ts), '02/01/2026');
});

test('page hors limites : 200 avec liste vide', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await chief(app, db, config);
  const res = await agent.get('/commandement/journal?page=99');
  assert.equal(res.status, 200);
  assert.match(res.text, /Aucune entrée/);
  assert.doesNotMatch(res.text, /<tr class="audit-row"/);
});

test('Administration : chiffres ; Commandement : dernières actions seulement avec audit.view, founder.create masqué', async () => {
  const { app, db, config } = makeApp();
  db.prepare("UPDATE ranks SET permissions = '[\"pages.manage\"]' WHERE name = 'Lieutenant'").run();
  const lt = await actor(app, db, config, { rankName: 'Lieutenant' });
  const plain = await lt.agent.get('/commandement');
  assert.equal(plain.status, 200);
  assert.doesNotMatch(plain.text, /Dernières actions|href="\/commandement\/journal"/);

  const f = await founder(app, db, config);
  assert.match((await f.agent.get('/admin')).text, /Agents actifs<\/dt><dd class="mono">2</);
  logAudit(db, { actorId: f.user.id, action: 'founder.create', target: 'secret-founder@lspd.test' });
  const viewer = await chief(app, db, config);
  const hidden = (await viewer.agent.get('/commandement')).text;
  assert.match(hidden, /Dernières actions/);
  assert.match(hidden, /Connexion/);
  assert.doesNotMatch(hidden, /Création de compte|secret-founder/);
  assert.match((await f.agent.get('/commandement')).text, /Création de compte/);
});
