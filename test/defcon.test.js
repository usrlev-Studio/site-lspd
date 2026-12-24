import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import request from 'supertest';
import { makeApp, createTestUser, loginAs, csrfFrom, enrollTotp } from './helpers.js';
import { openDb, SCHEMA_VERSION } from '../src/db/index.js';

async function actor(app, db, config, opts) {
  const user = await createTestUser(db, opts);
  const agent = await loginAs(app, user);
  enrollTotp(db, config, user.id);
  return { user, agent };
}

async function postDefcon(agent, body) {
  const token = csrfFrom(await agent.get('/commandement/defcon'));
  return agent.post('/commandement/defcon').type('form').send({ _csrf: token, ...body });
}

const banner = (html) => /<div class="defcon defcon-(\d)">\s*<p class="visually-hidden">Niveau d'alerte : ([^<]*)<\/p>/.exec(html);

test('bandeau : DEFCON 5 par défaut sur les pages publiques, piste décorative masquée aux lecteurs d\'écran', async () => {
  const { app } = makeApp();
  for (const path of ['/', '/actualites', '/connexion', '/page-inconnue']) {
    const res = await request(app).get(path);
    const found = banner(res.text);
    assert.ok(found, path);
    assert.equal(found[1], '5');
    assert.equal(found[2], 'DEFCON 5 · Situation normale');
  }
  const home = await request(app).get('/');
  assert.match(home.text, /<div class="defcon-track" aria-hidden="true">/);
});

test('changement de niveau avec message : bandeau mis à jour, message échappé, audit', async () => {
  const { app, db, config } = makeApp();
  const { agent, user } = await actor(app, db, config, { rankName: 'Chief of Police' });
  const res = await postDefcon(agent, { level: '2', message: '  Gilet  obligatoire\n<script>alert(1)</script>  ' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/commandement/defcon');

  const home = await request(app).get('/');
  const found = banner(home.text);
  assert.equal(found[1], '2');
  assert.equal(found[2], 'DEFCON 2 · Alerte élevée · Gilet obligatoire &lt;script&gt;alert(1)&lt;/script&gt;');
  assert.doesNotMatch(home.text, /<script>alert/);

  const row = db.prepare('SELECT level, message, updated_by FROM defcon').get();
  assert.deepEqual({ ...row }, { level: 2, message: 'Gilet obligatoire <script>alert(1)</script>', updated_by: user.id });
  const audit = db.prepare("SELECT target, actor_id FROM audit_log WHERE action = 'defcon.update'").get();
  assert.deepEqual({ ...audit }, { target: 'defcon:2', actor_id: user.id });

  const form = await agent.get('/commandement/defcon');
  assert.match(form.text, /Actuellement : <strong>DEFCON 2 · Alerte élevée<\/strong>/);
  assert.match(form.text, /value="2" required checked/);
});

test('niveau sans message : le bandeau n\'affiche que le niveau', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { rankName: 'Chief of Police' });
  await postDefcon(agent, { level: '2', message: 'Ancien message' });
  assert.equal((await postDefcon(agent, { level: '3', message: '' })).status, 302);
  assert.equal(banner((await request(app).get('/')).text)[2], 'DEFCON 3 · Vigilance renforcée');
});

test('entrées invalides : 400 et niveau inchangé', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { rankName: 'Chief of Police' });
  for (const body of [{ level: '6', message: '' }, { level: '0' }, { level: '2.5' }, { message: 'Sans niveau' },
    { level: '1', message: 'x'.repeat(161) }, { level: ['1', '2'], message: '' }, { level: '1', message: ['a', 'b'] }]) {
    const res = await postDefcon(agent, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.match(res.text, /class="form-error"/);
  }
  assert.equal(db.prepare('SELECT level FROM defcon').get().level, 5);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'defcon.update'").get().n, 0);
});

test('message de 160 caractères accepté', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { rankName: 'Chief of Police' });
  assert.equal((await postDefcon(agent, { level: '4', message: 'é'.repeat(160) })).status, 302);
  assert.equal(db.prepare('SELECT message FROM defcon').get().message.length, 160);
});

test('accès : sans defcon.manage 403, sans connexion redirection, sans jeton CSRF 403', async () => {
  const { app, db, config } = makeApp();
  db.prepare("UPDATE ranks SET permissions = '[\"announcements.manage\"]' WHERE name = 'Lieutenant'").run();
  const { agent } = await actor(app, db, config, { rankName: 'Lieutenant' });
  assert.equal((await agent.get('/commandement/defcon')).status, 403);
  const token = csrfFrom(await agent.get('/commandement'));
  assert.equal((await agent.post('/commandement/defcon').type('form').send({ _csrf: token, level: '1' })).status, 403);
  assert.doesNotMatch((await agent.get('/commandement')).text, /href="\/commandement\/defcon"/);

  const anon = await request(app).get('/commandement/defcon');
  assert.equal(anon.status, 302);
  assert.equal(anon.headers.location, '/connexion');

  const chief = await actor(app, db, config, { rankName: 'Chief of Police' });
  assert.match((await chief.agent.get('/commandement')).text, /href="\/commandement\/defcon"/);
  assert.equal((await chief.agent.post('/commandement/defcon').type('form').send({ level: '1' })).status, 403);
  assert.equal(db.prepare('SELECT level FROM defcon').get().level, 5);
});

test('migration d\'une base en version 1 : table DEFCON, permission ajoutée aux seuls grades complets, admin.access et ranks.manage retirées', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lspd-db-')), 'v1.db');
  // Base v1 minimale construite à la main : seules les tables des grades et des comptes comptent pour la migration 2.
  const v1 = new Database(file);
  v1.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY);
    CREATE TABLE backup_codes (user_id INTEGER);
    CREATE TABLE announcements (id INTEGER PRIMARY KEY, created_at INTEGER);
    CREATE TABLE ranks (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, position INTEGER NOT NULL UNIQUE,
    permissions TEXT NOT NULL DEFAULT '[]');`);
  const all = ['admin.access', 'announcements.manage', 'pages.manage', 'users.manage', 'ranks.manage', 'audit.view'];
  v1.prepare('INSERT INTO ranks (name, position, permissions) VALUES (?, ?, ?)').run('Chef', 2, JSON.stringify(all));
  v1.prepare('INSERT INTO ranks (name, position, permissions) VALUES (?, ?, ?)').run('Lieutenant', 1, '["admin.access"]');
  v1.pragma('user_version = 1');
  v1.close();

  const db = openDb(file);
  assert.equal(db.pragma('user_version', { simple: true }), SCHEMA_VERSION);
  assert.deepEqual({ ...db.prepare('SELECT level, message, updated_by, updated_at FROM defcon').get() },
    { level: 5, message: '', updated_by: null, updated_at: null });
  const perms = Object.fromEntries(db.prepare('SELECT name, permissions FROM ranks').all()
    .map((r) => [r.name, JSON.parse(r.permissions)]));
  assert.deepEqual(perms, { Chef: ['announcements.manage', 'pages.manage', 'users.manage', 'audit.view', 'defcon.manage'],
    Lieutenant: [] });
  assert.throws(() => db.prepare('UPDATE defcon SET level = 6').run(), /CHECK/);
  db.close();
});

test('GET /api/defcon : niveau public en JSON, sans session ni données personnelles', async () => {
  const { app, db, config } = makeApp();
  const initial = await request(app).get('/api/defcon');
  assert.equal(initial.status, 200);
  assert.match(initial.headers['content-type'], /application\/json/);
  assert.equal(initial.headers['cache-control'], 'no-cache');
  assert.equal(initial.headers['set-cookie'], undefined);
  assert.deepEqual(initial.body, { level: 5, label: 'Situation normale', message: '', updatedAt: null });

  const chief = await actor(app, db, config, { staff_role: 'founder' });
  const page = await chief.agent.get('/commandement/defcon');
  await chief.agent.post('/commandement/defcon').type('form').send({ _csrf: csrfFrom(page), level: '2', message: 'Gilet obligatoire' });
  const { body } = await request(app).get('/api/defcon');
  assert.deepEqual(Object.keys(body).sort(), ['label', 'level', 'message', 'updatedAt']);
  assert.equal(body.level, 2);
  assert.equal(body.label, 'Alerte élevée');
  assert.equal(body.message, 'Gilet obligatoire');
  assert.ok(Number.isInteger(body.updatedAt) && Math.abs(Date.now() - body.updatedAt) < 60_000);
  // Écriture impossible par cette adresse.
  assert.notEqual((await request(app).post('/api/defcon').send({ level: 1 })).status, 200);
  assert.equal(db.prepare('SELECT level FROM defcon').get().level, 2);
});

test('Commandement : defcon.manage seul suffit, tuile affichée seulement avec la permission', async () => {
  const { app, db, config } = makeApp();
  db.prepare("UPDATE ranks SET permissions = '[\"defcon.manage\"]' WHERE name = 'Sergeant I'").run();
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  assert.match((await agent.get('/commandement')).text, /href="\/commandement\/defcon"/);
  assert.equal((await agent.get('/admin')).status, 403);
  const res = await postDefcon(agent, { level: '3', message: 'Contrôles renforcés' });
  assert.equal(res.status, 302);
  assert.equal(db.prepare('SELECT level FROM defcon').get().level, 3);

  db.prepare("UPDATE ranks SET permissions = '[\"audit.view\"]' WHERE name = 'Captain'").run();
  const other = await loginAs(app, await createTestUser(db, { rankName: 'Captain' }));
  assert.doesNotMatch((await other.get('/commandement')).text, /href="\/commandement\/defcon"/);
});
