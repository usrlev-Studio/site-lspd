import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, verifyDummy, validateNewPassword, generateTempPassword } from '../src/auth/passwords.js';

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
