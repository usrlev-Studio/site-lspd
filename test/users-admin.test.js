import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import sharp from 'sharp';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeApp, createTestUser, loginAs, csrfFrom, enrollTotp } from './helpers.js';
import { findRankByName } from '../src/models/ranks.js';
import { createUser, findUserByEmail, findUserById } from '../src/models/users.js';
import { findUpload } from '../src/models/uploads.js';
import { verifyPassword } from '../src/auth/passwords.js';

const rankId = (db, name) => findRankByName(db, name).id;
const png = () => sharp({ create: { width: 40, height: 30, channels: 3, background: '#335' } }).png().toBuffer();

function grantUsers(db, rankName) {
  db.prepare('UPDATE ranks SET permissions = ? WHERE name = ?').run('["users.manage"]', rankName);
}

async function actor(app, db, config, opts) {
  const user = await createTestUser(db, opts);
  const agent = await loginAs(app, user);
  enrollTotp(db, config, user.id);
  return { user, agent };
}

const newFields = (db, over = {}) => ({ email: 'Nouveau@LSPD.test', first_name: 'Nina', last_name: 'Neuve', badge: 'N-100',
  rank_id: String(rankId(db, 'Cadet')), ...over });

async function post(agent, from, path, fields = {}) {
  const token = csrfFrom(await agent.get(from));
  return agent.post(path).type('form').send({ _csrf: token, ...fields });
}

test('Sergeant avec users.manage ne voit pas un Lieutenant et reçoit 404 à sa modification', async () => {
  const { app, db, config } = makeApp();
  grantUsers(db, 'Sergeant I');
  const lt = await createTestUser(db, { rankName: 'Lieutenant' });
  const cadet = await createTestUser(db, { rankName: 'Cadet' });
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  const list = await agent.get('/commandement/comptes');
  assert.equal(list.status, 200);
  assert.doesNotMatch(list.text, new RegExp(lt.email));
  assert.match(list.text, new RegExp(cadet.email));
  const hidden = await agent.get(`/commandement/comptes/${lt.id}/modifier`);
  const unknown = await agent.get('/commandement/comptes/99999/modifier');
  assert.equal(hidden.status, 404);
  assert.equal(hidden.text.replace(/value="[^"]*"/g, ''), unknown.text.replace(/value="[^"]*"/g, ''));
  const token = csrfFrom(list);
  for (const p of ['modifier', 'desactiver', 'reactiver', 'reinitialiser-mot-de-passe', 'reinitialiser-2fa']) {
    assert.equal((await agent.post(`/commandement/comptes/${lt.id}/${p}`).type('form').send({ _csrf: token })).status, 404, p);
    assert.equal((await agent.post(`/commandement/comptes/99999/${p}`).type('form').send({ _csrf: token })).status, 404, p);
  }
  assert.equal(findUserById(db, lt.id).active, 1);
});

test('accès : sans users.manage → 403 ; entrée « Comptes » au Commandement avec la permission', async () => {
  const { app, db, config } = makeApp();
  db.prepare("UPDATE ranks SET permissions = '[\"audit.view\"]' WHERE name = 'Sergeant II'").run();
  const { agent: no } = await actor(app, db, config, { rankName: 'Sergeant II' });
  assert.equal((await no.get('/commandement/comptes')).status, 403);
  assert.equal((await no.get('/commandement/comptes/nouveau')).status, 403);
  assert.doesNotMatch((await no.get('/commandement')).text, /href="\/commandement\/comptes"/);
  db.prepare("UPDATE ranks SET permissions = '[\"users.manage\"]' WHERE name = 'Sergeant I'").run();
  const { agent: manager } = await actor(app, db, config, { rankName: 'Sergeant I' });
  assert.match((await manager.get('/commandement')).text, /href="\/commandement\/comptes"/);
  assert.equal((await manager.get('/commandement/comptes')).status, 200);
  assert.equal((await request(app).get('/commandement/comptes')).status, 302);
});

test('créer un compte : mot de passe temporaire affiché une fois, must_change_password = 1, audit, email en minuscules', async () => {
  const { app, db, config } = makeApp();
  grantUsers(db, 'Sergeant I');
  const { agent, user } = await actor(app, db, config, { rankName: 'Sergeant I' });
  const res = await post(agent, '/commandement/comptes/nouveau', '/commandement/comptes/nouveau', newFields(db));
  assert.equal(res.status, 200);
  assert.match(res.headers['cache-control'], /no-store/);
  const row = findUserByEmail(db, 'nouveau@lspd.test');
  assert.equal(row.email, 'nouveau@lspd.test');
  assert.equal(row.must_change_password, 1);
  const shown = /<code[^>]*>([A-Za-z0-9]{16})<\/code>/.exec(res.text)?.[1];
  assert.ok(shown, 'mot de passe temporaire affiché');
  assert.equal(await verifyPassword(row.password_hash, shown), true);
  const audit = db.prepare("SELECT * FROM audit_log WHERE action = 'user.create'").get();
  assert.equal(audit.target, `user:${row.id}`);
  assert.equal(audit.actor_id, user.id);
  assert.doesNotMatch(JSON.stringify(audit), new RegExp(shown));
  // la liste ne le montre plus
  assert.doesNotMatch((await agent.get('/commandement/comptes')).text, new RegExp(shown));
});

test('identifiant seul : complété en @lspd.gov, en minuscules ; le formulaire de modification ne montre que l\'identifiant', async () => {
  const { app, db, config } = makeApp();
  grantUsers(db, 'Sergeant I');
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  const url = '/commandement/comptes/nouveau';
  const form = await agent.get(url);
  assert.match(form.text, /<label for="email">Identifiant de connexion<\/label>/);
  assert.match(form.text, /class="input-suffix-text">@lspd\.gov</);
  assert.equal((await post(agent, url, url, newFields(db, { email: ' J.Doe ' }))).status, 200);
  const row = findUserByEmail(db, 'j.doe@lspd.gov');
  assert.ok(row);
  const edit = await agent.get(`/commandement/comptes/${row.id}/modifier`);
  assert.match(edit.text, /name="email"[^>]*value="j\.doe"/s);
  const dup = await post(agent, url, url, newFields(db, { email: 'j.doe@LSPD.gov', badge: 'N-101' }));
  assert.equal(dup.status, 400);
  assert.match(dup.text, /Cet identifiant est déjà utilisé/);
});

test('créer : grade ≥ au sien → 400 ; email en double (casse différente) → 400 ; email invalide → 400 ; matricule en double → 400', async () => {
  const { app, db, config } = makeApp();
  grantUsers(db, 'Sergeant I');
  const existing = await createTestUser(db);
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  const url = '/commandement/comptes/nouveau';
  const same = await post(agent, url, url, newFields(db, { rank_id: String(rankId(db, 'Sergeant I')) }));
  assert.equal(same.status, 400);
  assert.match(same.text, /grade/i);
  const above = await post(agent, url, url, newFields(db, { rank_id: String(rankId(db, 'Lieutenant')) }));
  assert.equal(above.status, 400);
  const dup = await post(agent, url, url, newFields(db, { email: existing.email.toUpperCase() }));
  assert.equal(dup.status, 400);
  assert.match(dup.text, /déjà/);
  for (const email of ['h ross', 'x@', '@lspd.gov']) {
    const bad = await post(agent, url, url, newFields(db, { email }));
    assert.equal(bad.status, 400, email);
    assert.match(bad.text, /identifiant est invalide/);
  }
  const badge = await post(agent, url, url, newFields(db, { badge: findUserById(db, existing.id).badge }));
  assert.equal(badge.status, 400);
  const badBadge = await post(agent, url, url, newFields(db, { badge: 'a b!' }));
  assert.equal(badBadge.status, 400);
  const longName = await post(agent, url, url, newFields(db, { first_name: 'x'.repeat(41) }));
  assert.equal(longName.status, 400);
  const raw = await agent.post(url).type('form').send({ _csrf: csrfFrom(await agent.get(url)) });
  assert.equal(raw.status, 400);
  assert.equal(findUserByEmail(db, 'nouveau@lspd.test'), undefined);
});

test('Admin ne peut pas attribuer le rôle Admin (403, aucun changement) ; le champ n\'est pas affiché ; Founder peut', async () => {
  const { app, db, config } = makeApp();
  const { agent: adm } = await actor(app, db, config, { staff_role: 'admin' });
  const form = await adm.get('/commandement/comptes/nouveau');
  assert.doesNotMatch(form.text, /staff_role/);
  const url = '/commandement/comptes/nouveau';
  const denied = await post(adm, url, url, newFields(db, { staff_role: 'admin' }));
  assert.equal(denied.status, 403);
  assert.equal(findUserByEmail(db, 'nouveau@lspd.test'), undefined);
  const target = await createTestUser(db, { rankName: 'Cadet' });
  const edit = `/commandement/comptes/${target.id}/modifier`;
  const denied2 = await post(adm, edit, edit, { first_name: 'Zed', last_name: 'Z', badge: 'ZZ1', email: target.email,
    rank_id: String(rankId(db, 'Cadet')), staff_role: 'admin' });
  assert.equal(denied2.status, 403);
  assert.equal(findUserById(db, target.id).first_name, 'Agent');
  assert.equal(findUserById(db, target.id).staff_role, null);

  const { agent: founder } = await actor(app, db, config, { staff_role: 'founder', rankName: 'Chief of Police' });
  assert.match((await founder.get(url)).text, /name="staff_role"/);
  const ok = await post(founder, url, url, newFields(db, { staff_role: 'admin' }));
  assert.equal(ok.status, 200);
  assert.equal(findUserByEmail(db, 'nouveau@lspd.test').staff_role, 'admin');
  const promote = await post(founder, edit, edit, { first_name: 'Zed', last_name: 'Z', badge: 'ZZ1', email: target.email,
    rank_id: String(rankId(db, 'Cadet')), staff_role: 'admin' });
  assert.equal(promote.status, 302);
  assert.equal(findUserById(db, target.id).staff_role, 'admin');
  const back = await post(founder, edit, edit, { first_name: 'Zed', last_name: 'Z', badge: 'ZZ1', email: target.email,
    rank_id: String(rankId(db, 'Cadet')), staff_role: '' });
  assert.equal(back.status, 302);
  assert.equal(findUserById(db, target.id).staff_role, null);
  const bogus = await post(founder, edit, edit, { first_name: 'Zed', last_name: 'Z', badge: 'ZZ1', email: target.email,
    rank_id: String(rankId(db, 'Cadet')), staff_role: 'founder' });
  assert.equal(bogus.status, 400);
  assert.equal(findUserById(db, target.id).staff_role, null);
});

test('agent connecté désactivé par un admin → redirigé vers /connexion ; idem après réinitialisation du mot de passe', async () => {
  const { app, db, config } = makeApp();
  const { agent: adm } = await actor(app, db, config, { staff_role: 'admin' });
  const victim = await createTestUser(db);
  const vAgent = await loginAs(app, victim);
  assert.equal((await vAgent.get('/agent')).status, 200);
  const off = await post(adm, '/commandement/comptes', `/commandement/comptes/${victim.id}/desactiver`);
  assert.equal(off.status, 302);
  const after = await vAgent.get('/agent');
  assert.equal(after.status, 302);
  assert.match(after.headers.location, /\/connexion/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(victim.id).n, 0);
  await post(adm, '/commandement/comptes', `/commandement/comptes/${victim.id}/reactiver`);
  assert.equal(findUserById(db, victim.id).active, 1);

  const other = await createTestUser(db);
  const oAgent = await loginAs(app, other);
  const reset = await post(adm, '/commandement/comptes', `/commandement/comptes/${other.id}/reinitialiser-mot-de-passe`);
  assert.equal(reset.status, 200);
  assert.match(reset.headers['cache-control'], /no-store/);
  const temp = /<code[^>]*>([A-Za-z0-9]{16})<\/code>/.exec(reset.text)?.[1];
  assert.ok(temp);
  const row = findUserById(db, other.id);
  assert.equal(row.must_change_password, 1);
  assert.equal(await verifyPassword(row.password_hash, temp), true);
  const audits = db.prepare("SELECT * FROM audit_log WHERE action LIKE 'user.%'").all();
  assert.doesNotMatch(JSON.stringify(audits), new RegExp(temp));
  const after2 = await oAgent.get('/agent');
  assert.equal(after2.status, 302);
  assert.match(after2.headers.location, /\/connexion/);
  assert.deepEqual(audits.map((a) => a.action), ['user.deactivate', 'user.reactivate', 'user.reset_password']);
});

test('réinitialiser le mot de passe : lève le blocage ; 2FA : efface secret, dernier pas et codes de secours', async () => {
  const { app, db, config } = makeApp();
  const { agent: adm } = await actor(app, db, config, { staff_role: 'admin' });
  const t = await createTestUser(db);
  enrollTotp(db, config, t.id);
  db.prepare('UPDATE users SET totp_last_step = 5, failed_logins = 7, locked_until = ? WHERE id = ?').run(Date.now() + 1e6, t.id);
  db.prepare('INSERT INTO backup_codes (user_id, code_hash) VALUES (?, ?)').run(t.id, 'h');
  await post(adm, '/commandement/comptes', `/commandement/comptes/${t.id}/reinitialiser-mot-de-passe`);
  let row = findUserById(db, t.id);
  assert.equal(row.failed_logins, 0);
  assert.equal(row.locked_until, null);
  const res = await post(adm, '/commandement/comptes', `/commandement/comptes/${t.id}/reinitialiser-2fa`);
  assert.equal(res.status, 302);
  row = findUserById(db, t.id);
  assert.equal(row.totp_secret_enc, null);
  assert.equal(row.totp_last_step, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM backup_codes WHERE user_id = ?').get(t.id).n, 0);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'user.reset_2fa'").get());
});

test('modifier son propre compte via /commandement/comptes/:id → 404 ; un Founder reste intouchable', async () => {
  const { app, db, config } = makeApp();
  const { agent, user } = await actor(app, db, config, { staff_role: 'admin' });
  assert.equal((await agent.get(`/commandement/comptes/${user.id}/modifier`)).status, 404);
  const founder = await createTestUser(db, { staff_role: 'founder' });
  assert.equal((await agent.get(`/commandement/comptes/${founder.id}/modifier`)).status, 404);
  const { agent: f, user: fu } = await actor(app, db, config, { staff_role: 'founder' });
  assert.equal((await f.get(`/commandement/comptes/${fu.id}/modifier`)).status, 404);
  const list = await f.get('/commandement/comptes');
  assert.doesNotMatch(list.text, new RegExp(fu.email));
});

test('modifier : changement de grade (assignable) déconnecte la cible ; grade trop haut → 400 ; doublons → 400', async () => {
  const { app, db, config } = makeApp();
  grantUsers(db, 'Sergeant I');
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  const t = await createTestUser(db);
  const other = await createTestUser(db);
  const tAgent = await loginAs(app, t);
  const edit = `/commandement/comptes/${t.id}/modifier`;
  const base = { email: t.email, first_name: 'Neo', last_name: 'Mod', badge: 'M-1', rank_id: String(rankId(db, 'Officer I')) };
  const res = await post(agent, edit, edit, base);
  assert.equal(res.status, 302);
  assert.equal(findUserById(db, t.id).rank_id, rankId(db, 'Officer I'));
  assert.equal((await tAgent.get('/agent')).status, 302);
  const up = await post(agent, edit, edit, { ...base, rank_id: String(rankId(db, 'Sergeant I')) });
  assert.equal(up.status, 400);
  const dupBadge = await post(agent, edit, edit, { ...base, badge: findUserById(db, other.id).badge });
  assert.equal(dupBadge.status, 400);
  assert.equal(findUserById(db, t.id).rank_id, rankId(db, 'Officer I'));
  // pas de changement de grade : sessions conservées
  const keep = await loginAs(app, t);
  await post(agent, edit, edit, { ...base, first_name: 'Neo2' });
  assert.equal((await keep.get('/agent')).status, 200);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'user.update'").get());
});

test('photo : envoyée en visibilité agents, remplacée → ancien fichier supprimé ; image invalide → 400', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const t = await createTestUser(db);
  const edit = `/commandement/comptes/${t.id}/modifier`;
  const fields = { email: t.email, first_name: 'Pho', last_name: 'To', badge: 'P-1', rank_id: String(rankId(db, 'Cadet')) };
  const send = async (img) => {
    let req = agent.post(edit).field('_csrf', csrfFrom(await agent.get(edit)));
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return req.attach('image', img, 'a.png');
  };
  assert.equal((await send(await png())).status, 302);
  const first = findUserById(db, t.id).photo_upload_id;
  const up = findUpload(db, first);
  assert.equal(up.visibility, 'agents');
  assert.ok(existsSync(join(config.uploadsDir, up.filename)));
  assert.equal((await send(await png())).status, 302);
  const second = findUserById(db, t.id).photo_upload_id;
  assert.notEqual(second, first);
  assert.equal(findUpload(db, first), undefined);
  assert.equal(existsSync(join(config.uploadsDir, up.filename)), false);
  assert.equal((await send(Buffer.from('pas une image'))).status, 400);
  assert.equal(findUserById(db, t.id).photo_upload_id, second);
});

test('photo actuelle affichée dans le formulaire de modification', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const t = await createTestUser(db);
  const edit = `/commandement/comptes/${t.id}/modifier`;
  assert.doesNotMatch((await agent.get(edit)).text, /Photo actuelle/);
  let req = agent.post(edit).field('_csrf', csrfFrom(await agent.get(edit)));
  for (const [k, v] of Object.entries({ email: t.email, first_name: 'A', last_name: 'B', badge: 'PH-1', rank_id: String(rankId(db, 'Cadet')) })) req = req.field(k, v);
  assert.equal((await req.attach('image', await png(), 'a.png')).status, 302);
  const photoId = findUserById(db, t.id).photo_upload_id;
  assert.match((await agent.get(edit)).text, new RegExp(`src="/media/${photoId}"[^>]*alt="Photo actuelle"`));
});

test('création : doublon ou grade refusé avant tout traitement d\'image (aucun fichier écrit)', async () => {
  const { app, db, config } = makeApp();
  grantUsers(db, 'Sergeant I');
  const existing = await createTestUser(db);
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  const url = '/commandement/comptes/nouveau';
  for (const over of [{ email: existing.email }, { rank_id: String(rankId(db, 'Lieutenant')) }]) {
    let req = agent.post(url).field('_csrf', csrfFrom(await agent.get(url)));
    for (const [k, v] of Object.entries(newFields(db, over))) req = req.field(k, v);
    assert.equal((await req.attach('image', await png(), 'a.png')).status, 400);
  }
  assert.deepEqual(readdirSync(config.uploadsDir), []);
});

test('modifier l\'email : accepté (minuscules, audit, sessions coupées) ; doublon casse différente, invalide → 400', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const t = await createTestUser(db);
  const other = await createTestUser(db);
  const tAgent = await loginAs(app, t);
  const edit = `/commandement/comptes/${t.id}/modifier`;
  const base = { first_name: 'Agent', last_name: 'Mail', badge: findUserById(db, t.id).badge, rank_id: String(rankId(db, 'Cadet')) };
  const dup = await post(agent, edit, edit, { ...base, email: other.email.toUpperCase() });
  assert.equal(dup.status, 400);
  assert.match(dup.text, /déjà/);
  assert.equal((await post(agent, edit, edit, { ...base, email: 'no pe' })).status, 400);
  assert.equal((await tAgent.get('/agent')).status, 200);
  const ok = await post(agent, edit, edit, { ...base, email: '  Nouveau.Mail@LSPD.test ' });
  assert.equal(ok.status, 302);
  assert.equal(findUserById(db, t.id).email, 'nouveau.mail@lspd.test');
  assert.equal((await tAgent.get('/agent')).status, 302);
  const audit = db.prepare("SELECT details FROM audit_log WHERE action = 'user.update'").get();
  assert.match(audit.details, /email/);
  assert.match(audit.details, /nouveau\.mail@lspd\.test/);
  // email inchangé : sessions conservées
  const keep = await loginAs(app, { ...t, email: 'nouveau.mail@lspd.test' });
  assert.equal((await post(agent, edit, edit, { ...base, email: 'nouveau.mail@lspd.test', first_name: 'Autre' })).status, 302);
  assert.equal((await keep.get('/agent')).status, 200);
});

test('email démesuré (150 000 caractères) : 400 immédiat, l\'expression régulière ne bloque pas le serveur', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const token = csrfFrom(await agent.get('/commandement/comptes/nouveau'));
  const started = Date.now();
  const res = await agent.post('/commandement/comptes/nouveau').type('form')
    .send({ _csrf: token, ...newFields(db, { email: `a@${'.'.repeat(150_000)}@` }) });
  const elapsed = Date.now() - started;
  assert.equal(res.status, 400);
  assert.match(res.text, /ne doit pas dépasser 254 caractères/);
  assert.ok(elapsed < 1000, `${elapsed} ms`);
});

test('matricule : unicité insensible à la casse (création, modification, base)', async () => {
  const { app, db, config } = makeApp();
  grantUsers(db, 'Sergeant I');
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  const url = '/commandement/comptes/nouveau';
  assert.equal((await post(agent, url, url, newFields(db, { badge: 'Ab-1', email: 'un@lspd.test' }))).status, 200);
  const dup = await post(agent, url, url, newFields(db, { badge: 'aB-1', email: 'deux@lspd.test' }));
  assert.equal(dup.status, 400);
  assert.match(dup.text, /Ce matricule est déjà utilisé\./);
  const second = createUser(db, { email: 'trois@lspd.test', first_name: 'T', last_name: 'T', badge: 'zz-9', rank_id: rankId(db, 'Cadet'), password_hash: 'h' });
  assert.throws(() => db.prepare("UPDATE users SET badge = 'AB-1' WHERE id = ?").run(second), /UNIQUE/);
});
