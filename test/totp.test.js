import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { randomBytes } from 'node:crypto';
import { makeApp, createTestUser, csrfFrom, enrollTotp, totpCode } from './helpers.js';
import { encryptSecret, decryptSecret, verifyTotp, generateBackupCodes, useBackupCode, generateTotpSetup }
  from '../src/auth/totp.js';
import { findUserById } from '../src/models/users.js';
import { purgeExpiredSessions } from '../src/auth/sessions.js';

const sessionState = (db) => db.prepare('SELECT state FROM sessions').get()?.state;

async function loginToPending(app, user) {
  const agent = request.agent(app);
  const page = await agent.get('/connexion');
  const res = await agent.post('/connexion').type('form')
    .send({ _csrf: csrfFrom(page), email: user.email, password: user.password });
  assert.equal(res.headers.location, '/connexion/2fa');
  return agent;
}

const post2fa = async (agent, code) => {
  const page = await agent.get('/connexion/2fa');
  return agent.post('/connexion/2fa').type('form').send({ _csrf: csrfFrom(page), code });
};

test('chiffrement : aller-retour, IV aléatoire, payload modifié ou mauvaise clé → lève', () => {
  const key = randomBytes(32);
  const a = encryptSecret(key, 'JBSWY3DPEHPK3PXP');
  assert.match(a, /^[\w-]+\.[\w-]+\.[\w-]+$/);
  assert.notEqual(a, encryptSecret(key, 'JBSWY3DPEHPK3PXP'));
  assert.equal(decryptSecret(key, a), 'JBSWY3DPEHPK3PXP');
  const [iv, tag, data] = a.split('.');
  const flipped = `${data[0] === 'A' ? 'B' : 'A'}${data.slice(1)}`;
  assert.throws(() => decryptSecret(key, `${iv}.${tag}.${flipped}`));
  assert.throws(() => decryptSecret(key, `${iv}.${tag}`));
  assert.throws(() => decryptSecret(key, 'x'));
  assert.throws(() => decryptSecret(randomBytes(32), a));
});

test('generateTotpSetup : émetteur LSPD, URL otpauth, QR en data URL', async () => {
  const s = await generateTotpSetup('a@lspd.test');
  assert.match(s.otpauthUrl, /^otpauth:\/\/totp\/.*issuer=LSPD/);
  assert.match(s.qrDataUrl, /^data:image\/png;base64,/);
  assert.ok(s.otpauthUrl.includes(s.secret));
});

test('code TOTP valide accepté une fois, rejoué refusé ; mauvais code et pas ancien refusés', async () => {
  const { db, config } = makeApp();
  const u = await createTestUser(db);
  const secret = enrollTotp(db, config, u.id);
  assert.equal(await verifyTotp(db, u, 'abcdef', config.totpKey), false);
  assert.equal(await verifyTotp(db, u, '12345', config.totpKey), false);
  const code = await totpCode(secret);
  assert.equal(await verifyTotp(db, u, code, config.totpKey), true);
  assert.equal(await verifyTotp(db, u, code, config.totpKey), false);
  assert.equal(await verifyTotp(db, u, await totpCode(secret, -1), config.totpKey), false);
  assert.ok(findUserById(db, u.id).totp_last_step > 0);
  assert.equal(await verifyTotp(db, u, await totpCode(secret, 1), config.totpKey), true);
  assert.equal(await verifyTotp(db, u, await totpCode(secret, 5), config.totpKey), false);
});

test('rejeu parallèle du même code : un seul succès', async () => {
  const { db, config } = makeApp();
  const u = await createTestUser(db);
  const code = await totpCode(enrollTotp(db, config, u.id));
  const res = await Promise.all([1, 2, 3].map(() => verifyTotp(db, u, code, config.totpKey)));
  assert.equal(res.filter(Boolean).length, 1);
});

test('code de secours : 10 codes, stockés hachés, usage unique, regénération remplace', async () => {
  const { db } = makeApp();
  const u = await createTestUser(db);
  const codes = generateBackupCodes(db, u.id);
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  const rows = db.prepare('SELECT code_hash FROM backup_codes WHERE user_id = ?').all(u.id);
  assert.equal(rows.length, 10);
  assert.ok(rows.every((r) => /^[0-9a-f]{64}$/.test(r.code_hash) && !codes.includes(r.code_hash)));
  assert.equal(useBackupCode(db, u.id, 'ZZZZZ-ZZZZZ'), false);
  assert.equal(useBackupCode(db, u.id, codes[0].toLowerCase()), true);
  assert.equal(useBackupCode(db, u.id, codes[0]), false);
  const other = await createTestUser(db);
  assert.equal(useBackupCode(db, other.id, codes[1]), false);
  const fresh = generateBackupCodes(db, u.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM backup_codes WHERE user_id = ?').get(u.id).n, 10);
  assert.equal(useBackupCode(db, u.id, codes[1]), false);
  assert.equal(useBackupCode(db, u.id, fresh[0]), true);
});

test('connexion avec 2FA : /agent inaccessible tant que le code manque ; bon code → session neuve authentifiée', async () => {
  const { app, db, config } = makeApp();
  const u = await createTestUser(db);
  const secret = enrollTotp(db, config, u.id);
  const agent = await loginToPending(app, u);
  assert.equal(sessionState(db), 'pending_2fa');
  assert.equal((await agent.get('/agent')).headers.location, '/connexion');
  assert.equal((await agent.get('/connexion/2fa')).status, 200);
  const before = db.prepare('SELECT id_hash FROM sessions').get().id_hash;
  const bad = await post2fa(agent, '000000');
  assert.equal(bad.status, 401);
  assert.match(bad.text, /Code invalide\./);
  assert.equal(sessionState(db), 'pending_2fa');
  const ok = await post2fa(agent, await totpCode(secret));
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.location, '/agent');
  assert.equal(sessionState(db), 'authenticated');
  assert.notEqual(db.prepare('SELECT id_hash FROM sessions').get().id_hash, before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 1);
  assert.equal((await agent.get('/agent')).status, 200);
});

test('connexion avec code de secours : accepté une seule fois', async () => {
  const { app, db, config } = makeApp();
  const u = await createTestUser(db);
  enrollTotp(db, config, u.id);
  const [code] = generateBackupCodes(db, u.id);
  const a1 = await loginToPending(app, u);
  assert.equal((await post2fa(a1, code)).status, 302);
  const a2 = await loginToPending(app, u);
  assert.equal((await post2fa(a2, code)).status, 401);
});

test('POST /connexion/2fa sans session pending_2fa : redirection /connexion', async () => {
  const { app } = makeApp();
  const agent = request.agent(app);
  const page = await agent.get('/connexion');
  const res = await agent.post('/connexion/2fa').type('form').send({ _csrf: csrfFrom(page), code: '123456' });
  assert.equal(res.headers.location, '/connexion');
  assert.equal((await agent.get('/connexion/2fa')).headers.location, '/connexion');
});

test('2FA : 5 mauvais codes bloquent le compte (même avec le bon code) via le verrou par compte', async () => {
  const { app, db, config } = makeApp();
  const u = await createTestUser(db);
  const secret = enrollTotp(db, config, u.id);
  const agent = await loginToPending(app, u);
  for (let i = 0; i < 5; i++) assert.equal((await post2fa(agent, '000000')).status, 401);
  assert.ok(findUserById(db, u.id).locked_until > Date.now());
  assert.equal((await post2fa(agent, await totpCode(secret))).status, 401);
  assert.equal(sessionState(db), 'pending_2fa');
});

test('2FA : limiteur par IP (11e tentative → 429)', async () => {
  const { app, db, config } = makeApp();
  const u = await createTestUser(db);
  enrollTotp(db, config, u.id);
  const agent = await loginToPending(app, u);
  const token = csrfFrom(await agent.get('/connexion/2fa'));
  db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL').run();
  let last;
  for (let i = 0; i < 11; i++) {
    last = await agent.post('/connexion/2fa').type('form').send({ _csrf: token, code: '000000' });
    if (i < 10) assert.equal(last.status, 401);
    if (i % 4 === 3) db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL').run();
  }
  assert.equal(last.status, 429);
});

test('session pending_2fa : expire après 10 min, purgée, détruite si le compte est désactivé', async () => {
  const { app, db, config } = makeApp();
  const u = await createTestUser(db);
  enrollTotp(db, config, u.id);
  const agent = await loginToPending(app, u);
  db.prepare('UPDATE sessions SET created_at = ?').run(Date.now() - 11 * 60_000);
  assert.equal((await agent.get('/connexion/2fa')).headers.location, '/connexion');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);

  await loginToPending(app, u);
  db.prepare('UPDATE sessions SET created_at = ?').run(Date.now() - 11 * 60_000);
  purgeExpiredSessions(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);

  const a3 = await loginToPending(app, u);
  db.prepare('UPDATE sessions SET created_at = ?').run(Date.now() - 5 * 60_000);
  purgeExpiredSessions(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 1);
  db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(u.id);
  assert.equal((await a3.get('/connexion/2fa')).headers.location, '/connexion');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
});

test('session pending_2fa : détruite si le compte est supprimé', async () => {
  const { app, db, config } = makeApp();
  const u = await createTestUser(db);
  enrollTotp(db, config, u.id);
  const agent = await loginToPending(app, u);
  db.prepare('DELETE FROM audit_log').run();
  db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
  assert.equal((await agent.get('/connexion/2fa')).headers.location, '/connexion');
});

test('sans sessionMiddleware monté, startSession/destroySession ne plantent pas', async () => {
  const { db, config } = makeApp();
  const { startSession, destroySession } = await import('../src/auth/sessions.js');
  const req = { app: { locals: { db, config } } };
  const res = { cookie() {}, clearCookie() {}, locals: {} };
  startSession(req, res, { state: 'anon' });
  destroySession(req, res);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
});

test('fenêtre TOTP : pas ±1 accepté, ±2 refusé', async () => {
  const { db, config } = makeApp();
  for (const [offset, expected] of [[1, true], [-1, true], [2, false], [-2, false]]) {
    const u = await createTestUser(db);
    const secret = enrollTotp(db, config, u.id);
    assert.equal(verifyTotp(db, u, totpCode(secret, offset), config.totpKey), expected, String(offset));
  }
});

test('reconnexion avec le bon mot de passe : ne remet pas à zéro le verrou 2FA', async () => {
  const { app, db, config } = makeApp();
  const u = await createTestUser(db);
  const secret = enrollTotp(db, config, u.id);
  let agent = await loginToPending(app, u);
  for (let i = 0; i < 4; i++) assert.equal((await post2fa(agent, '000000')).status, 401);
  agent = await loginToPending(app, u);
  assert.equal(findUserById(db, u.id).failed_logins, 4);
  assert.equal(findUserById(db, u.id).locked_until, null);
  for (let i = 0; i < 4; i++) assert.equal((await post2fa(agent, '000000')).status, 401);
  assert.ok(findUserById(db, u.id).locked_until > Date.now());
  assert.equal((await post2fa(agent, totpCode(secret))).status, 401);
  assert.equal(sessionState(db), 'pending_2fa');
});
