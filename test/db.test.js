import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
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
    assert.deepEqual(perms, r.position >= 12
      ? ['announcements.manage', 'pages.manage', 'users.manage', 'audit.view', 'defcon.manage'] : []);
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

test('migration d\'une base en version 3 : les comptes existants se verront encore proposer la 2FA', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lspd-db-')), 'v3.db');
  // Base v3 minimale : seule la table des comptes compte pour la migration 4.
  const v3 = new Database(file);
  v3.exec(`CREATE TABLE ranks (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, position INTEGER NOT NULL UNIQUE,
    permissions TEXT NOT NULL DEFAULT '[]');
    INSERT INTO ranks (name, position) VALUES ('Chef', 1);
    CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL);
    INSERT INTO users (email) VALUES ('chef@lspd.gov');
    CREATE TABLE absences (user_id INTEGER, start_date TEXT);
    CREATE TABLE backup_codes (user_id INTEGER);
    CREATE TABLE announcements (id INTEGER PRIMARY KEY, created_at INTEGER);`);
  v3.pragma('user_version = 3');
  v3.close();

  const db = openDb(file);
  assert.equal(db.pragma('user_version', { simple: true }), SCHEMA_VERSION);
  assert.equal(db.prepare('SELECT totp_prompt_skipped FROM users').get().totp_prompt_skipped, 0);
  db.close();
});
