import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';

const KEY = 'ab'.repeat(32);

test('loadConfig applique les valeurs par défaut', () => {
  const c = loadConfig({ TOTP_ENC_KEY: KEY });
  assert.equal(c.host, '127.0.0.1');
  assert.equal(c.port, 3000);
  assert.equal(c.dbFile, 'data/lspd.db');
  assert.equal(c.uploadsDir, 'data/uploads');
  assert.equal(c.cookieSecure, true);
  assert.equal(c.trustProxy, false);
  assert.equal(c.totpKey.length, 32);
});

test('loadConfig refuse une TOTP_ENC_KEY invalide', () => {
  assert.throws(() => loadConfig({ TOTP_ENC_KEY: 'abc' }), /TOTP_ENC_KEY/);
  assert.throws(() => loadConfig({}), /TOTP_ENC_KEY/);
  assert.throws(() => loadConfig({ TOTP_ENC_KEY: 'zz'.repeat(32) }), /TOTP_ENC_KEY/);
});

test('loadConfig interprète COOKIE_SECURE et TRUST_PROXY', () => {
  assert.equal(loadConfig({ TOTP_ENC_KEY: KEY, COOKIE_SECURE: 'false' }).cookieSecure, false);
  assert.equal(loadConfig({ TOTP_ENC_KEY: KEY, TRUST_PROXY: '1' }).trustProxy, 1);
  assert.throws(() => loadConfig({ TOTP_ENC_KEY: KEY, TRUST_PROXY: 'true' }), /TRUST_PROXY/);
  assert.equal(loadConfig({ TOTP_ENC_KEY: KEY, TRUST_PROXY: 'loopback' }).trustProxy, 'loopback');
});

test('loadConfig refuse un port invalide', () => {
  assert.throws(() => loadConfig({ TOTP_ENC_KEY: KEY, PORT: '99999' }), /PORT/);
});

test('loadConfig n\'accepte que NODE_ENV production, development ou test', () => {
  assert.equal(loadConfig({ TOTP_ENC_KEY: KEY }).nodeEnv, 'production');
  for (const v of ['production', 'development', 'test']) assert.equal(loadConfig({ TOTP_ENC_KEY: KEY, NODE_ENV: v }).nodeEnv, v);
  for (const v of ['', 'prod', 'Production']) {
    assert.throws(() => loadConfig({ TOTP_ENC_KEY: KEY, NODE_ENV: v }), /NODE_ENV doit valoir production, development ou test/);
  }
});
