import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { makeApp, createTestUser, loginAs, csrfFrom } from './helpers.js';
import { reserveAttempt, confirmSuccess } from '../src/auth/lockout.js';
import { findUserById } from '../src/models/users.js';

const MSG = 'Identifiants invalides.';
const cookieOf = (res) => (res.headers['set-cookie'] ?? []).find((c) => c.startsWith('lspd_sid='));
const sessionCount = (db) => db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;

async function tryLogin(app, email, password) {
  const agent = request.agent(app);
  const page = await agent.get('/connexion');
  return agent.post('/connexion').type('form').send({ _csrf: csrfFrom(page), email, password });
}

test('connexion valide : cookie HttpOnly SameSite=Lax et redirection /agent', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  const res = await tryLogin(app, u.email, u.password);
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/agent');
  const c = cookieOf(res);
  assert.match(c, /HttpOnly/);
  assert.match(c, /SameSite=Lax/);
  assert.match(c, /Path=\//);
  assert.doesNotMatch(c, /Domain|Secure/);
});

test('COOKIE_SECURE=true : cookie __Host- Secure, aller-retour authentifié', async () => {
  const { app, db } = makeApp({ env: { COOKIE_SECURE: 'true' } });
  const u = await createTestUser(db);
  const page = await request(app).get('/connexion');
  const c1 = page.headers['set-cookie'][0];
  assert.match(c1, /^__Host-lspd_sid=/);
  assert.match(c1, /Secure/);
  assert.doesNotMatch(c1, /Domain/);
  const res = await request(app).post('/connexion').set('Cookie', c1.split(';')[0]).type('form')
    .send({ _csrf: csrfFrom(page), email: u.email, password: u.password });
  assert.equal(res.status, 302);
  const c2 = res.headers['set-cookie'][0];
  assert.match(c2, /^__Host-lspd_sid=/);
  assert.match(c2, /Secure/);
  const home = await request(app).get('/agent').set('Cookie', c2.split(';')[0]);
  assert.equal(home.status, 200);
  const out = await request(app).post('/deconnexion').set('Cookie', c2.split(';')[0]).type('form')
    .send({ _csrf: csrfFrom(home) });
  assert.match(out.headers['set-cookie'][0], /^__Host-lspd_sid=;/);
});

test('la session en base ne contient que le hash SHA-256 du jeton', async () => {
  const { app, db } = makeApp();
  const res = await request(app).get('/connexion');
  const token = /lspd_sid=([^;]+)/.exec(cookieOf(res))[1];
  const row = db.prepare('SELECT id_hash FROM sessions').get();
  assert.notEqual(row.id_hash, token);
  assert.match(row.id_hash, /^[0-9a-f]{64}$/);
});

test('identifiant seul : @lspd.gov ajouté, casse et espaces ignorés ; adresse complète acceptée', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  db.prepare('UPDATE users SET email = ? WHERE id = ?').run('h.ross@lspd.gov', u.id);
  const page = await request(app).get('/connexion');
  assert.match(page.text, /<label for="email">Identifiant<\/label>/);
  assert.match(page.text, /class="input-suffix-text">@lspd\.gov</);
  for (const id of ['h.ross', ' H.Ross ', 'h.ross@lspd.gov', 'H.ROSS@LSPD.GOV']) {
    const res = await tryLogin(app, id, u.password);
    assert.equal(res.status, 302, id);
    assert.equal(res.headers.location, '/agent');
  }
  const wrong = await tryLogin(app, 'h.ros', u.password);
  assert.equal(wrong.status, 401);
  assert.match(wrong.text, new RegExp(MSG));
  assert.match(wrong.text, /value="h\.ros"/);
  assert.equal((await tryLogin(app, 'h.ross@lspd.test', u.password)).status, 401);
});

test('mauvais mot de passe et email inconnu : même message et même statut', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  const a = await tryLogin(app, u.email, 'mauvais-mot-de-passe');
  const b = await tryLogin(app, 'inconnu@lspd.test', 'mauvais-mot-de-passe');
  assert.equal(a.status, b.status);
  assert.equal(a.status, 401);
  assert.match(a.text, new RegExp(MSG));
  assert.match(b.text, new RegExp(MSG));
});

test('entrées invalides (types, tailles) : même échec générique, sans plantage', async () => {
  const { app } = makeApp();
  for (const [email, password] of [['a'.repeat(300), 'x'], ['a@b.c', 'x'.repeat(500)], ['', '']]) {
    const res = await tryLogin(app, email, password);
    assert.equal(res.status, 401);
    assert.match(res.text, new RegExp(MSG));
  }
  const agent = request.agent(app);
  const page = await agent.get('/connexion');
  const res = await agent.post('/connexion').type('form').send(`_csrf=${csrfFrom(page)}&email[]=a&password[]=b`);
  assert.equal(res.status, 401);
});

test('compte inactif : même message générique', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(u.id);
  const res = await tryLogin(app, u.email, u.password);
  assert.equal(res.status, 401);
  assert.match(res.text, new RegExp(MSG));
});

test("identifiant de session régénéré à la connexion", async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  const agent = request.agent(app);
  const page = await agent.get('/connexion');
  const before = /lspd_sid=([^;]+)/.exec(cookieOf(page))[1];
  const res = await agent.post('/connexion').type('form')
    .send({ _csrf: csrfFrom(page), email: u.email, password: u.password });
  const after = /lspd_sid=([^;]+)/.exec(cookieOf(res))[1];
  assert.notEqual(before, after);
  assert.equal(sessionCount(db), 1);
  // l'ancien cookie ne donne plus accès
  const old = await request(app).get('/agent').set('Cookie', `lspd_sid=${before}`);
  assert.equal(old.status, 302);
});

test('POST sans jeton CSRF : 403 ; sans session : redirection connexion, jamais de connexion', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  const agent = request.agent(app);
  await agent.get('/connexion');
  const noToken = await agent.post('/connexion').type('form').send({ email: u.email, password: u.password });
  assert.equal(noToken.status, 403);
  const bad = await agent.post('/connexion').type('form').send({ _csrf: 'x', email: u.email, password: u.password });
  assert.equal(bad.status, 403);
  const noSession = await request(app).post('/connexion').type('form').send({ email: u.email, password: u.password });
  assert.equal(noSession.status, 302);
  assert.equal(noSession.headers.location, '/connexion?session=expiree');
  assert.equal(sessionCount(db), 1);
});

test('POST avec Origin étranger : 403 ; Origin identique accepté', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  const agent = request.agent(app);
  const page = await agent.get('/connexion');
  const body = { _csrf: csrfFrom(page), email: u.email, password: u.password };
  const evil = await agent.post('/connexion').set('Origin', 'https://evil.example').type('form').send(body);
  assert.equal(evil.status, 403);
  const nul = await agent.post('/connexion').set('Origin', 'null').type('form').send(body);
  assert.equal(nul.status, 403);
  const host = 'lspd.test';
  const ok = await agent.post('/connexion').set('Host', host).set('Origin', `http://${host}`).type('form').send(body);
  assert.equal(ok.status, 302);
});

test('deux onglets : le même jeton CSRF reste valide pour deux POST successifs', async () => {
  const { app } = makeApp();
  const agent = request.agent(app);
  const token = csrfFrom(await agent.get('/connexion'));
  assert.equal(csrfFrom(await agent.get('/connexion')), token);
  for (let i = 0; i < 2; i++) {
    const res = await agent.post('/connexion').type('form').send({ _csrf: token, email: 'x@lspd.test', password: 'faux' });
    assert.equal(res.status, 401);
  }
  const { app: app2, db } = makeApp();
  const agent2 = await loginAs(app2, await createTestUser(db));
  const t2 = csrfFrom(await agent2.get('/agent'));
  assert.equal(csrfFrom(await agent2.get('/agent')), t2);
  assert.equal((await agent2.post('/deconnexion').type('form').send({ _csrf: t2 })).status, 302);
});

test('5 échecs : compte bloqué même avec le bon mot de passe ; débloqué après expiration', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  for (let i = 0; i < 5; i++) reserveAttempt(db, findUserById(db, u.id));
  const locked = await tryLogin(app, u.email, u.password);
  assert.equal(locked.status, 401);
  assert.match(locked.text, new RegExp(MSG));
  db.prepare('UPDATE users SET locked_until = ? WHERE id = ?').run(Date.now() - 1, u.id);
  const ok = await tryLogin(app, u.email, u.password);
  assert.equal(ok.status, 302);
  assert.equal(findUserById(db, u.id).failed_logins, 0);
});

test('lockout : doublement du blocage, plafond 1 h, remise à zéro', async () => {
  const { db } = makeApp();
  const u = await createTestUser(db);
  const row = () => findUserById(db, u.id);
  const expire = () => db.prepare('UPDATE users SET locked_until = 1 WHERE id = ?').run(u.id);
  const lockMs = () => row().locked_until - Date.now();
  for (let i = 0; i < 4; i++) reserveAttempt(db, row());
  assert.equal(row().locked_until, null);
  assert.equal(reserveAttempt(db, row()), 5);
  assert.ok(Math.abs(lockMs() - 60_000) < 2000);
  assert.equal(reserveAttempt(db, row()), null);
  expire();
  reserveAttempt(db, row());
  assert.ok(Math.abs(lockMs() - 120_000) < 2000);
  for (let i = 0; i < 30; i++) { expire(); reserveAttempt(db, row()); }
  assert.ok(Math.abs(lockMs() - 3_600_000) < 2000);
  expire();
  const n = reserveAttempt(db, row());
  assert.equal(confirmSuccess(db, row(), n - 1), false);
  assert.equal(confirmSuccess(db, row(), n), true);
  assert.equal(row().failed_logins, 0);
  assert.equal(row().locked_until, null);
});

test('requêtes parallèles : le verrou tient, le bon mot de passe est refusé', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  const agent = request.agent(app);
  const token = csrfFrom(await agent.get('/connexion'));
  const send = (password) => request(app).post('/connexion').set('Cookie', agent.jar.getCookies({ path: '/', domain: '127.0.0.1', script: false, secure: false }).toValueString())
    .type('form').send({ _csrf: token, email: u.email, password });
  for (let i = 0; i < 5; i++) assert.equal((await send('mauvais')).status, 401);
  const res = await Promise.all([...Array(3).fill('mauvais'), u.password].map(send));
  assert.ok(res.every((r) => r.status === 401), res.map((r) => r.status).join());
  const row = findUserById(db, u.id);
  assert.ok(row.failed_logins >= 5);
  assert.ok(row.locked_until > Date.now());
  assert.equal((await send(u.password)).status, 401);
});

test('11e tentative depuis la même IP en 15 min : 429', async () => {
  const { app } = makeApp();
  const agent = request.agent(app);
  const page = await agent.get('/connexion');
  const token = csrfFrom(page);
  let last;
  for (let i = 0; i < 11; i++) {
    last = await agent.post('/connexion').type('form').send({ _csrf: token, email: 'x@lspd.test', password: 'mauvais' });
    if (i < 10) assert.equal(last.status, 401);
  }
  assert.equal(last.status, 429);
  assert.match(last.text, /Trop de tentatives/);
});

test('/agent exige une session authentifiée', async () => {
  const { app, db } = makeApp();
  const anon = await request(app).get('/agent');
  assert.equal(anon.status, 302);
  assert.equal(anon.headers.location, '/connexion');
  const u = await createTestUser(db);
  const agent = await loginAs(app, u);
  const res = await agent.get('/agent');
  assert.equal(res.status, 200);
  assert.match(res.text, /Espace agent/);
  assert.match(res.text, /Agent/);
});

test('compte avec 2FA : état pending_2fa, redirection /connexion/2fa', async () => {
  const { app, db } = makeApp();
  const withTotp = await createTestUser(db);
  db.prepare("UPDATE users SET totp_secret_enc = 'x' WHERE id = ?").run(withTotp.id);
  const r2 = await tryLogin(app, withTotp.email, withTotp.password);
  assert.equal(r2.headers.location, '/connexion/2fa');
});

test('session inactive depuis plus de 2 h : redirection vers /connexion et session supprimée', async () => {
  const { app, db } = makeApp();
  const agent = await loginAs(app, await createTestUser(db));
  db.prepare('UPDATE sessions SET last_seen_at = ?').run(Date.now() - 2 * 3600_000 - 1000);
  const res = await agent.get('/agent');
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/connexion');
  assert.equal(sessionCount(db), 0);
});

test('session de plus de 12 h : expirée même si active', async () => {
  const { app, db } = makeApp();
  const agent = await loginAs(app, await createTestUser(db));
  db.prepare('UPDATE sessions SET created_at = ?').run(Date.now() - 12 * 3600_000 - 1000);
  const res = await agent.get('/agent');
  assert.equal(res.headers.location, '/connexion');
});

test('last_seen_at mis à jour au plus une fois par minute', async () => {
  const { app, db } = makeApp();
  const agent = await loginAs(app, await createTestUser(db));
  const seen = () => db.prepare('SELECT last_seen_at FROM sessions').get().last_seen_at;
  const t0 = seen();
  await agent.get('/agent');
  assert.equal(seen(), t0);
  db.prepare('UPDATE sessions SET last_seen_at = ?').run(t0 - 120_000);
  await agent.get('/agent');
  assert.ok(seen() > t0 - 60_000);
});

test('compte désactivé : session supprimée à la requête suivante', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  const agent = await loginAs(app, u);
  db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(u.id);
  const res = await agent.get('/agent');
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/connexion');
  assert.equal(sessionCount(db), 0);
});

test('déconnexion supprime la session en base', async () => {
  const { app, db } = makeApp();
  const agent = await loginAs(app, await createTestUser(db));
  assert.equal(sessionCount(db), 1);
  const token = csrfFrom(await agent.get('/agent'));
  const res = await agent.post('/deconnexion').type('form').send({ _csrf: token });
  assert.equal(res.status, 302);
  assert.equal(sessionCount(db), 0);
  assert.equal((await agent.get('/agent')).headers.location, '/connexion');
});

test('purgeExpiredSessions et destroyUserSessions', async () => {
  const { db } = makeApp();
  const { purgeExpiredSessions, destroyUserSessions } = await import('../src/auth/sessions.js');
  const u = await createTestUser(db);
  const now = Date.now();
  const ins = db.prepare("INSERT INTO sessions (id_hash, user_id, state, csrf_token, created_at, last_seen_at) VALUES (?, ?, ?, 'c', ?, ?)");
  ins.run('a', null, 'anon', now - 3700_000, now - 3700_000);
  ins.run('b', null, 'anon', now, now);
  ins.run('c', u.id, 'authenticated', now - 3600_000, now - 3 * 3600_000);
  ins.run('d', u.id, 'authenticated', now - 13 * 3600_000, now);
  ins.run('e', u.id, 'authenticated', now, now);
  purgeExpiredSessions(db);
  assert.deepEqual(db.prepare('SELECT id_hash FROM sessions ORDER BY id_hash').all().map((r) => r.id_hash), ['b', 'e']);
  ins.run('f', u.id, 'authenticated', now, now);
  destroyUserSessions(db, u.id, { exceptIdHash: 'e' });
  assert.deepEqual(db.prepare('SELECT id_hash FROM sessions ORDER BY id_hash').all().map((r) => r.id_hash), ['b', 'e']);
  destroyUserSessions(db, u.id);
  assert.equal(sessionCount(db), 1);
});

test('CSRF : session expirée -> redirection vers /connexion avec message, aucune action exécutée', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  const agent = await loginAs(app, u);
  const token = csrfFrom(await agent.get('/compte'));
  db.prepare('UPDATE sessions SET last_seen_at = ?').run(Date.now() - 2 * 3600_000 - 1000);
  const hash = findUserById(db, u.id).password_hash;
  const res = await agent.post('/compte/mot-de-passe').type('form')
    .send({ _csrf: token, current_password: u.password, new_password: 'Nouveau-mot-de-passe-77' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/connexion?session=expiree');
  assert.equal(findUserById(db, u.id).password_hash, hash);
  const login = await agent.get(res.headers.location);
  assert.equal(login.status, 200);
  assert.match(login.text, /Session expirée, reconnectez-vous\./);
  assert.doesNotMatch((await agent.get('/connexion')).text, /Session expirée/);
});

test('CSRF : page de connexion périmée -> message de session expirée ; jeton faux avec session valide -> 403', async () => {
  const { app, db } = makeApp();
  const anon = request.agent(app);
  const page = await anon.get('/connexion');
  db.prepare('UPDATE sessions SET created_at = ?').run(Date.now() - 3600_000 - 1000);
  const res = await anon.post('/connexion').type('form').send({ _csrf: csrfFrom(page), email: 'a@b.c', password: 'x' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/connexion?session=expiree');
  const live = request.agent(app);
  await live.get('/connexion');
  assert.equal((await live.post('/connexion').type('form').send({ _csrf: 'faux', email: 'a@b.c', password: 'x' })).status, 403);
  assert.equal((await request(app).get('/connexion?session=autre')).text.includes('Session expirée'), false);
});
