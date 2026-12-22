import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, verifyDummy, validateNewPassword, generateTempPassword, parsePasswordList } from '../src/auth/passwords.js';

test('hash puis verify', async () => {
  const h = await hashPassword('Patrouille-Vespucci-42');
  assert.ok(h.startsWith('$argon2id$'));
  assert.equal(await verifyPassword(h, 'Patrouille-Vespucci-42'), true);
  assert.equal(await verifyPassword(h, 'autre'), false);
  assert.equal(await verifyPassword('pas-un-hash', 'x'), false);
  assert.equal(await verifyDummy('x'), false);
});

test('validateNewPassword', () => {
  const email = 'j.martinez@lspd.gov';
  assert.ok(validateNewPassword('court', { email }));
  assert.ok(validateNewPassword('a'.repeat(129), { email }));
  assert.ok(validateNewPassword('azertyuiop123456', { email }));
  assert.ok(validateNewPassword('AZERTYUIOP123456', { email }));
  assert.ok(validateNewPassword('j.martinez-2026!', { email }));
  assert.equal(validateNewPassword('Patrouille-Vespucci-42', { email }), null);
});

test('generateTempPassword', () => {
  const p = generateTempPassword();
  assert.equal(p.length, 16);
  assert.notEqual(p, generateTempPassword());
  assert.equal(validateNewPassword(p, { email: 'a@b.fr' }), null);
});

test('parsePasswordList tolère CRLF et lignes vides', () => {
  const s = parsePasswordList('abcdefghijkl\r\n\r\n  motdepasse1234 \r\nxyz\n');
  assert.deepEqual([...s], ['abcdefghijkl', 'motdepasse1234', 'xyz']);
});

test('bornes de longueur 12 / 128', () => {
  const e = { email: 'a@b.fr' };
  assert.equal(validateNewPassword('Xk9!Xk9!Xk9!', e), null);
  assert.ok(validateNewPassword('Xk9!Xk9!Xk9', e));
  assert.equal(validateNewPassword('Xk9!'.repeat(32), e), null);
  assert.ok(validateNewPassword('Xk9!'.repeat(32) + 'a', e));
});

test('garde-fous > 128 caractères et non-chaînes', async () => {
  const h = await hashPassword('Patrouille-Vespucci-42');
  const long = 'a'.repeat(129);
  await assert.rejects(hashPassword(long));
  assert.equal(await verifyPassword(h, long), false);
  assert.equal(await verifyPassword(h, undefined), false);
  assert.equal(await verifyPassword(h, { a: 1 }), false);
  assert.equal(await verifyDummy(long), false);
  assert.equal(await verifyDummy(null), false);
});
