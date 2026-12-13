import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/index.js';
import { createFounder } from '../scripts/create-founder.js';
import { resetAccount, parseArgs } from '../scripts/reset-account.js';
import { findUserById, updateUser } from '../src/models/users.js';
import { findRankByName } from '../src/models/ranks.js';
import { verifyPassword } from '../src/auth/passwords.js';

const founder = { email: 'f@lspd.gov', first_name: 'F', last_name: 'L', badge: '001', rankName: 'Officer I',
  password: 'Patrouille-Vespucci-42' };

test('createFounder', async () => {
  const db = openDb(':memory:');
  const id = await createFounder(db, founder);
  const u = findUserById(db, id);
  assert.equal(u.staff_role, 'founder');
  assert.equal(u.must_change_password, 0);
  assert.equal(await verifyPassword(u.password_hash, founder.password), true);
  await assert.rejects(createFounder(db, { ...founder, email: 'g@lspd.gov', badge: '2', password: 'faible' }));
  await assert.rejects(createFounder(db, { ...founder, email: 'h@lspd.gov', badge: '3', rankName: 'Nope' }));
});

test('resetAccount', async () => {
  const db = openDb(':memory:');
  const id = await createFounder(db, founder);
  updateUser(db, id, { totp_secret_enc: 'x', failed_logins: 7, locked_until: Date.now() + 1e6 });
  const now = Date.now();
  db.prepare("INSERT INTO sessions (id_hash,user_id,state,csrf_token,created_at,last_seen_at) VALUES ('h',?,'authenticated','c',?,?)").run(id, now, now);
  await resetAccount(db, 'F@lspd.gov', { password: 'Autre-Mot-De-Passe-77', resetTotp: true, rankName: 'Chief of Police' });
  const u = findUserById(db, id);
  assert.equal(u.totp_secret_enc, null);
  assert.equal(u.failed_logins, 0);
  assert.equal(u.locked_until, null);
  assert.equal(u.rank_id, findRankByName(db, 'Chief of Police').id);
  assert.equal(u.staff_role, 'founder');
  assert.equal(u.must_change_password, 1);
  assert.equal(await verifyPassword(u.password_hash, 'Autre-Mot-De-Passe-77'), true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id=?').get(id).n, 0);
  await assert.rejects(resetAccount(db, 'f@lspd.gov', { rankName: 'Nope' }), /grade/i);
  await assert.rejects(resetAccount(db, 'zz@lspd.gov', {}), /introuvable/i);
  await assert.rejects(resetAccount(db, 'f@lspd.gov', { password: 'faible' }));
});

test('parseArgs de reset-account', () => {
  assert.deepEqual(parseArgs(['a@b.fr', '--reset-totp', '--rank', 'Cadet']).opts,
    { resetTotp: true, ask: false, temp: false, rankName: 'Cadet' });
  assert.equal(parseArgs(['a@b.fr', '--temp']).opts.temp, true);
  assert.throws(() => parseArgs(['a@b.fr', '--rank']), /--rank/);
  assert.throws(() => parseArgs(['a@b.fr', '--rank', '--temp']), /--rank/);
  assert.throws(() => parseArgs(['a@b.fr', '--temp', '--password']), /--temp.*--password/);
  assert.throws(() => parseArgs(['a@b.fr', '--bidon']), /--bidon/);
});

test('createFounder : doublons en français, sans trace partielle', async () => {
  const db = openDb(':memory:');
  await createFounder(db, founder);
  await assert.rejects(createFounder(db, { ...founder, badge: '9' }), /Email déjà utilisé/);
  await assert.rejects(createFounder(db, { ...founder, email: 'z@lspd.gov' }), /Matricule déjà utilisé/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 1);
});

test('createFounder : email nettoyé (espaces, minuscules) comme dans le panel', async () => {
  const db = openDb(':memory:');
  const id = await createFounder(db, { ...founder, email: '  Chef.Founder@LSPD.Gov ' });
  assert.equal(findUserById(db, id).email, 'chef.founder@lspd.gov');
  assert.equal(db.prepare("SELECT target FROM audit_log WHERE action = 'founder.create'").get().target, 'chef.founder@lspd.gov');
});

test('resetAccount --reset-totp : secret, dernier pas TOTP et codes de secours effacés', async () => {
  const db = openDb(':memory:');
  const id = await createFounder(db, founder);
  updateUser(db, id, { totp_secret_enc: 'x', totp_last_step: 123 });
  db.prepare("INSERT INTO backup_codes (user_id, code_hash) VALUES (?, 'h1'), (?, 'h2')").run(id, id);
  await resetAccount(db, founder.email, { resetTotp: true });
  const u = findUserById(db, id);
  assert.equal(u.totp_secret_enc, null);
  assert.equal(u.totp_last_step, null);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM backup_codes WHERE user_id = ?').get(id).n, 0);
});

test('createFounder : matricule déjà utilisé même avec une autre casse', async () => {
  const db = openDb(':memory:');
  await createFounder(db, { ...founder, badge: 'Ab1' });
  await assert.rejects(createFounder(db, { ...founder, email: 'z@lspd.gov', badge: 'aB1' }), /Matricule déjà utilisé/);
});
