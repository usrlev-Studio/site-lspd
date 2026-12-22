import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, SCHEMA_VERSION } from '../src/db/index.js';

const RANKS = ['Cadet', 'Officer I', 'Officer II', 'Officer III', 'Sergeant I', 'Sergeant II', 'Lieutenant',
  'Captain', 'Commander', 'Deputy Chief', 'Assistant Chief', 'Chief of Police', 'Sécurité Intérieure'];
const names = (db) => db.prepare('SELECT name FROM ranks ORDER BY position').all().map((r) => r.name);

test('openDb crée les 13 grades par défaut', () => {
  const db = openDb(':memory:');
  assert.deepEqual(names(db), RANKS);
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
  db.close();
});

test('seul le haut de la hiérarchie a toutes les permissions', () => {
  const db = openDb(':memory:');
  const rows = db.prepare('SELECT position, permissions FROM ranks ORDER BY position').all();
  for (const r of rows) {
    const perms = JSON.parse(r.permissions);
    assert.equal(perms.length, r.position >= 12 ? 7 : 0);
    assert.ok(!perms.includes('absences.manage'));
  }
  db.close();
});

test('openDb est idempotent', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lspd-db-')), 'test.db');
  openDb(file).close();
  const db = openDb(file);
  assert.deepEqual(names(db), RANKS);
  assert.equal(db.pragma('user_version', { simple: true }), SCHEMA_VERSION);
  db.close();
});
