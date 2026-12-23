import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import request from 'supertest';
import { makeApp, createTestUser, loginAs, csrfFrom, enrollTotp, totpCode } from './helpers.js';
import { findUserById } from '../src/models/users.js';
import { decryptSecret, encryptSecret } from '../src/auth/totp.js';

const NEW_PASSWORD = 'Nouveau-secret-9731-xyz';
const sessionCount = (db) => db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;

async function postForm(agent, from, path, body) {
  const page = await agent.get(from);
  return agent.post(path).type('form').send({ _csrf: csrfFrom(page), ...body });
}

async function loginLocation(app, user) {
  const agent = request.agent(app);
  const page = await agent.get('/connexion');
  const res = await agent.post('/connexion').type('form').send({ _csrf: csrfFrom(page), email: user.email, password: user.password });
  return { agent, location: res.headers.location };
}

test('staff sans 2FA : activation proposée à la connexion, sans obligation', async () => {
  const { app, db } = makeApp();
  const { agent, location } = await loginLocation(app, await createTestUser(db, { staff_role: 'admin' }));
  assert.equal(location, '/compte/2fa/activer');
  for (const path of ['/agent', '/compte', '/compte/mot-de-passe']) assert.equal((await agent.get(path)).status, 200, path);
  const setup = await agent.get('/compte/2fa/activer');
  assert.equal(setup.status, 200);
  // « Passer » ouvre une fenêtre de confirmation (popover natif, sans script) qui rappelle le risque.
  assert.match(setup.text, /popovertarget="skip-2fa">Ne pas activer</);
  assert.match(setup.text, /<div id="skip-2fa" class="confirm-popover" popover /);
  assert.match(setup.text, /Continuer sans double authentification \?/);
  assert.match(setup.text, /mot de passe suffit/);
  assert.match(setup.text, /<form class="confirm-actions" method="post" action="\/compte\/2fa\/passer">/);
  assert.match(setup.text, /<button type="submit" class="button button-secondary">Continuer sans 2FA</);
  assert.match(setup.text, /Cette fenêtre ne sera plus proposée/);
  // Fenêtre par-dessus l'accueil de l'espace agent, rendu inerte derrière ; l'accueil seul n'a pas de fenêtre.
  assert.match(setup.text, /<div class="page-behind-modal" inert>[\s\S]*Bonjour, [\s\S]*<\/footer>\s*<\/div>\s*<div class="modal-layer">/);
  assert.match(setup.text, /role="dialog" aria-modal="true" aria-labelledby="modal-title"/);
  const home = await agent.get('/agent');
  assert.doesNotMatch(home.text, /modal-layer|inert/);
});

test('« Continuer sans 2FA » est retenu : plus proposé aux connexions suivantes, activable depuis Mon compte', async () => {
  const { app, db } = makeApp();
  const admin = await createTestUser(db, { staff_role: 'admin' });
  const { agent } = await loginLocation(app, admin);
  // Sans jeton CSRF, rien n'est enregistré.
  assert.equal((await agent.post('/compte/2fa/passer').type('form').send({})).status, 403);
  assert.equal(findUserById(db, admin.id).totp_prompt_skipped, 0);

  const res = await postForm(agent, '/compte/2fa/activer', '/compte/2fa/passer', {});
  assert.equal(res.headers.location, '/agent');
  assert.equal(findUserById(db, admin.id).totp_prompt_skipped, 1);
  assert.equal(db.prepare('SELECT pending_totp_enc FROM sessions').get().pending_totp_enc, null);
  const audit = db.prepare("SELECT actor_id FROM audit_log WHERE action = 'account.2fa_skipped'").all();
  assert.deepEqual(audit.map((a) => a.actor_id), [admin.id]);
  // Un second envoi ne journalise pas de nouveau.
  await postForm(agent, '/compte', '/compte/2fa/passer', {});
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'account.2fa_skipped'").get().n, 1);

  assert.equal((await loginLocation(app, admin)).location, '/agent');
  // L'activation reste possible à la demande.
  const setup = await agent.get('/compte/2fa/activer');
  assert.equal(setup.status, 200);
  assert.match(setup.text, /<img class="qr"/);
});

test('« Continuer sans 2FA » sans effet sur un compte qui a déjà la 2FA', async () => {
  const { app, db, config } = makeApp();
  const admin = await createTestUser(db, { staff_role: 'admin' });
  const agent = await loginAs(app, admin);
  enrollTotp(db, config, admin.id);
  const res = await postForm(agent, '/compte', '/compte/2fa/passer', {});
  assert.equal(res.headers.location, '/agent');
  assert.equal(findUserById(db, admin.id).totp_prompt_skipped, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'account.2fa_skipped'").get().n, 0);
});

test('agent sans permission ni 2FA : connexion directe vers /agent', async () => {
  const { app, db } = makeApp();
  assert.equal((await loginLocation(app, await createTestUser(db))).location, '/agent');
});

test('gradé avec une permission du Commandement sans 2FA : activation proposée à la connexion', async () => {
  const { app, db } = makeApp();
  db.prepare('UPDATE ranks SET permissions = ? WHERE name = ?').run('["defcon.manage"]', 'Sergeant I');
  assert.equal((await loginLocation(app, await createTestUser(db, { rankName: 'Sergeant I' }))).location, '/compte/2fa/activer');
});

test('balayage d\'arrivée : joué une seule fois après la connexion, jamais sur une visite normale', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await loginLocation(app, await createTestUser(db));
  const first = await agent.get('/agent');
  assert.match(first.text, /<html lang="fr" data-welcome>/);
  assert.match(first.text, /<div class="welcome-edge" aria-hidden="true"><\/div>/);
  assert.match(first.headers['set-cookie'].join(';'), /lspd_welcome=;/);
  assert.doesNotMatch((await agent.get('/agent')).text, /data-welcome/);
  // Échec de connexion : pas de marqueur.
  const failed = request.agent(app);
  const page = await failed.get('/connexion');
  const bad = await failed.post('/connexion').type('form').send({ _csrf: csrfFrom(page), email: 'x@lspd.gov', password: 'faux' });
  assert.equal(bad.status, 401);
  assert.doesNotMatch(String(bad.headers['set-cookie'] ?? ''), /lspd_welcome/);
  // Avec 2FA : marqueur posé seulement après le second facteur.
  const u = await createTestUser(db);
  const secret = enrollTotp(db, config, u.id);
  const twofa = request.agent(app);
  const p2 = await twofa.get('/connexion');
  const step1 = await twofa.post('/connexion').type('form').send({ _csrf: csrfFrom(p2), email: u.email, password: u.password });
  assert.doesNotMatch(String(step1.headers['set-cookie']), /lspd_welcome/);
  await postForm(twofa, '/connexion/2fa', '/connexion/2fa', { code: totpCode(secret) });
  assert.match((await twofa.get('/agent')).text, /data-welcome/);
  // Activation 2FA proposée à la connexion : balayage sous la fenêtre, une seule fois.
  const admin = await loginLocation(app, await createTestUser(db, { staff_role: 'admin' }));
  assert.equal(admin.location, '/compte/2fa/activer');
  assert.match((await admin.agent.get('/compte/2fa/activer')).text, /data-welcome/);
  assert.doesNotMatch((await admin.agent.get('/compte/2fa/activer')).text, /data-welcome/);
  assert.doesNotMatch((await admin.agent.get('/agent')).text, /data-welcome/);
});

test('activation 2FA : QR, mauvais code gardé en attente, bon code → codes de secours, accès rendu', async () => {
  const { app, db, config } = makeApp();
  const admin = await createTestUser(db, { staff_role: 'admin' });
  const agent = await loginAs(app, admin);
  const page = await agent.get('/compte/2fa/activer');
  assert.match(page.headers['cache-control'], /no-store/);
  assert.match(page.text, /<img class="qr" src="data:image\/png;base64,/);
  const pending = db.prepare('SELECT pending_totp_enc FROM sessions').get().pending_totp_enc;
  const secret = decryptSecret(config.totpKey, pending);
  assert.ok(page.text.includes(secret));
  assert.equal(findUserById(db, admin.id).totp_secret_enc, null);

  const bad = await postForm(agent, '/compte/2fa/activer', '/compte/2fa/activer', { password: admin.password, code: '000000' });
  assert.equal(bad.status, 400);
  assert.match(bad.text, /Code invalide/);
  assert.ok(bad.text.includes(secret));
  assert.equal(db.prepare('SELECT pending_totp_enc FROM sessions').get().pending_totp_enc, pending);
  assert.equal(findUserById(db, admin.id).totp_secret_enc, null);

  const noPassword = await postForm(agent, '/compte/2fa/activer', '/compte/2fa/activer', { password: 'mauvais-mot-de-passe', code: totpCode(secret) });
  assert.equal(noPassword.status, 401);
  assert.equal(findUserById(db, admin.id).totp_secret_enc, null);
  assert.equal(db.prepare('SELECT pending_totp_enc FROM sessions').get().pending_totp_enc, pending);

  const ok = await postForm(agent, '/compte/2fa/activer', '/compte/2fa/activer', { password: admin.password, code: totpCode(secret) });
  assert.equal(ok.status, 200);
  assert.equal([...ok.text.matchAll(/<li>[A-Z2-9]{5}-[A-Z2-9]{5}<\/li>/g)].length, 10);
  const row = findUserById(db, admin.id);
  assert.equal(decryptSecret(config.totpKey, row.totp_secret_enc), secret);
  assert.ok(row.totp_last_step > 0);
  assert.equal(db.prepare('SELECT pending_totp_enc FROM sessions').get().pending_totp_enc, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM backup_codes').get().n, 10);
  assert.equal((await agent.get('/agent')).status, 200);
  assert.equal((await agent.get('/compte/2fa/activer')).headers.location, '/compte');
});

test('désactivation 2FA possible pour un compte staff (mot de passe requis)', async () => {
  const { app, db, config } = makeApp();
  const admin = await createTestUser(db, { staff_role: 'admin' });
  const secret = enrollTotp(db, config, admin.id);
  const login = request.agent(app);
  const page = await login.get('/connexion');
  await login.post('/connexion').type('form').send({ _csrf: csrfFrom(page), email: admin.email, password: admin.password });
  await postForm(login, '/connexion/2fa', '/connexion/2fa', { code: totpCode(secret) });
  assert.match((await login.get('/compte')).text, /desactiver/);
  assert.equal((await postForm(login, '/compte', '/compte/2fa/desactiver', { password: 'mauvais-mot-de-passe' })).status, 401);
  assert.ok(findUserById(db, admin.id).totp_secret_enc);
  const res = await postForm(login, '/compte', '/compte/2fa/desactiver', { password: admin.password });
  assert.equal(res.status, 302);
  assert.equal(findUserById(db, admin.id).totp_secret_enc, null);
});

test('désactivation 2FA (agent) : mot de passe requis, supprime secret, codes de secours et pas utilisé', async () => {
  const { app, db, config } = makeApp();
  const u = await createTestUser(db);
  const secret = enrollTotp(db, config, u.id);
  db.prepare('UPDATE users SET totp_last_step = 5 WHERE id = ?').run(u.id);
  const agent = request.agent(app);
  const page = await agent.get('/connexion');
  await agent.post('/connexion').type('form').send({ _csrf: csrfFrom(page), email: u.email, password: u.password });
  await postForm(agent, '/connexion/2fa', '/connexion/2fa', { code: totpCode(secret) });
  db.prepare("INSERT INTO backup_codes (user_id, code_hash) VALUES (?, 'h')").run(u.id);
  const wrong = await postForm(agent, '/compte', '/compte/2fa/desactiver', { password: 'mauvais-mot-de-passe' });
  assert.equal(wrong.status, 401);
  assert.ok(findUserById(db, u.id).totp_secret_enc);
  const ok = await postForm(agent, '/compte', '/compte/2fa/desactiver', { password: u.password });
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.location, '/compte');
  assert.match((await agent.get('/compte')).text, /Double authentification désactivée/);
  const row = findUserById(db, u.id);
  assert.equal(row.totp_secret_enc, null);
  assert.equal(row.totp_last_step, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM backup_codes').get().n, 0);
});

test('must_change_password : redirigé vers /compte/mot-de-passe ; /deconnexion reste possible', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db, { must_change_password: true });
  const agent = await loginAs(app, u);
  for (const path of ['/agent', '/compte', '/compte/2fa/activer']) {
    assert.equal((await agent.get(path)).headers.location, '/compte/mot-de-passe', path);
  }
  const page = await agent.get('/compte/mot-de-passe');
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.text, /old_password/);
  assert.equal((await agent.post('/deconnexion').type('form').send({ _csrf: csrfFrom(page) })).status, 302);
});

test('must_change_password admin : mot de passe d\'abord, puis activation 2FA proposée', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db, { staff_role: 'admin', must_change_password: true });
  const agent = await loginAs(app, u);
  assert.equal((await agent.get('/compte/2fa/activer')).headers.location, '/compte/mot-de-passe');
  const res = await postForm(agent, '/compte/mot-de-passe', '/compte/mot-de-passe', { new_password: NEW_PASSWORD, confirm_password: NEW_PASSWORD });
  assert.equal(res.headers.location, '/compte/2fa/activer');
  assert.equal((await agent.get('/agent')).status, 200);
});

test('changement de mot de passe temporaire : autres sessions supprimées, session courante gardée', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db, { must_change_password: true });
  const other = await loginAs(app, u);
  const agent = await loginAs(app, u);
  assert.equal(sessionCount(db), 2);
  const res = await postForm(agent, '/compte/mot-de-passe', '/compte/mot-de-passe', { new_password: NEW_PASSWORD, confirm_password: NEW_PASSWORD });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/compte');
  assert.equal(sessionCount(db), 1);
  assert.equal(findUserById(db, u.id).must_change_password, 0);
  assert.equal((await other.get('/compte')).headers.location, '/connexion');
  assert.equal((await agent.get('/agent')).status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'account.password_changed'").get().n, 1);
  const again = await request.agent(app);
  const page = await again.get('/connexion');
  const login = await again.post('/connexion').type('form').send({ _csrf: csrfFrom(page), email: u.email, password: NEW_PASSWORD });
  assert.equal(login.status, 302);
});

test('changement normal : ancien mot de passe requis, règles de validation, confirmation', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  const agent = await loginAs(app, u);
  const send = (body) => postForm(agent, '/compte/mot-de-passe', '/compte/mot-de-passe', body);
  assert.equal((await send({ new_password: NEW_PASSWORD, confirm_password: NEW_PASSWORD })).status, 401);
  assert.equal((await send({ old_password: 'faux', new_password: NEW_PASSWORD, confirm_password: NEW_PASSWORD })).status, 401);
  const short = await send({ old_password: u.password, new_password: 'court', confirm_password: 'court' });
  assert.equal(short.status, 400);
  assert.match(short.text, /au moins 12/);
  const mismatch = await send({ old_password: u.password, new_password: NEW_PASSWORD, confirm_password: `${NEW_PASSWORD}x` });
  assert.equal(mismatch.status, 400);
  const same = await send({ old_password: u.password, new_password: u.password, confirm_password: u.password });
  assert.equal(same.status, 400);
  const arr = await agent.post('/compte/mot-de-passe').type('form')
    .send(`_csrf=${csrfFrom(await agent.get('/compte/mot-de-passe'))}&old_password[]=a&new_password[]=b`);
  assert.equal(arr.status, 401);
  const ok = await send({ old_password: u.password, new_password: NEW_PASSWORD, confirm_password: NEW_PASSWORD });
  assert.equal(ok.status, 302);
  assert.match((await agent.get('/compte')).text, /Mot de passe modifié/);
});

test('/compte et pages 2FA exigent une connexion ; POST sans CSRF refusé', async () => {
  const { app, db } = makeApp();
  for (const path of ['/compte', '/compte/mot-de-passe', '/compte/2fa/activer']) {
    assert.equal((await request(app).get(path)).headers.location, '/connexion', path);
  }
  const agent = await loginAs(app, await createTestUser(db));
  assert.equal((await agent.post('/compte/mot-de-passe').type('form').send({ new_password: 'x' })).status, 403);
  const page = await agent.get('/compte');
  assert.match(page.text, /Mon compte/);
  assert.match(page.text, /Activer la double authentification/);
});

test('secret 2FA en attente illisible (TOTP_ENC_KEY changée) : nouveau secret proposé, jamais de 500', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { app, db, config } = makeApp();
  const u = await createTestUser(db);
  const agent = await loginAs(app, u);
  assert.equal((await agent.get('/compte/2fa/activer')).status, 200);
  const foreign = encryptSecret(randomBytes(32), 'JBSWY3DPEHPK3PXP');
  const pending = () => db.prepare('SELECT pending_totp_enc FROM sessions').get().pending_totp_enc;

  db.prepare('UPDATE sessions SET pending_totp_enc = ?').run(foreign);
  const page = await agent.get('/compte/2fa/activer');
  assert.equal(page.status, 200);
  assert.notEqual(pending(), foreign);
  assert.ok(page.text.includes(decryptSecret(config.totpKey, pending())));

  db.prepare('UPDATE sessions SET pending_totp_enc = ?').run(foreign);
  const res = await agent.post('/compte/2fa/activer').type('form')
    .send({ _csrf: csrfFrom(page), password: u.password, code: '123456' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/compte/2fa/activer');
  assert.equal(pending(), null);
  assert.equal(findUserById(db, u.id).failed_logins, 0);
  assert.equal((await agent.get('/compte/2fa/activer')).status, 200);
});
