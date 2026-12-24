import { readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { seedDefaults } from './seed.js';

const SCHEMA = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

// Permissions de la version 1 : un grade qui les avait toutes reçoit aussi celles ajoutées ensuite.
const V1_PERMISSIONS = ['admin.access', 'announcements.manage', 'pages.manage', 'users.manage', 'ranks.manage', 'audit.view'];

// Migrations appliquées dans l'ordre à partir de user_version ; chacune dans une transaction.
const MIGRATIONS = [
  (db) => db.exec(SCHEMA),
  (db) => {
    db.exec(`CREATE TABLE defcon (id INTEGER PRIMARY KEY CHECK (id = 1),
      level INTEGER NOT NULL CHECK (level BETWEEN 1 AND 5), message TEXT NOT NULL DEFAULT '',
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL, updated_at INTEGER);
      INSERT INTO defcon (id, level) VALUES (1, 5);`);
    const update = db.prepare('UPDATE ranks SET permissions = ? WHERE id = ?');
    for (const rank of db.prepare('SELECT id, permissions FROM ranks').all()) {
      const perms = JSON.parse(rank.permissions);
      if (V1_PERMISSIONS.every((p) => perms.includes(p))) update.run(JSON.stringify([...perms, 'defcon.manage']), rank.id);
    }
  },
  // Absences : `absences.manage` n'est donné à aucun grade, l'administration l'attribue.
  (db) => db.exec(`CREATE TABLE absences (id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    start_date TEXT NOT NULL, end_date TEXT NOT NULL, reason TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'refused')),
    decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL, decided_at INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, CHECK (end_date >= start_date));
    CREATE INDEX idx_absences_dates ON absences(status, start_date, end_date);`),
  // « Continuer sans 2FA » est retenu : l'activation n'est plus proposée à chaque connexion.
  (db) => db.exec('ALTER TABLE users ADD COLUMN totp_prompt_skipped INTEGER NOT NULL DEFAULT 0'),
  // L'Administration (grades et permissions) devient réservée au staff : ses deux permissions quittent les grades.
  (db) => {
    const update = db.prepare('UPDATE ranks SET permissions = ? WHERE id = ?');
    for (const rank of db.prepare('SELECT id, permissions FROM ranks').all()) {
      const perms = JSON.parse(rank.permissions);
      const kept = perms.filter((p) => p !== 'admin.access' && p !== 'ranks.manage');
      if (kept.length !== perms.length) update.run(JSON.stringify(kept), rank.id);
    }
  },
  // Index des recherches par agent et de la liste complète des annonces, qui parcouraient toute la table.
  (db) => db.exec(`CREATE INDEX idx_absences_user ON absences(user_id, start_date);
    CREATE INDEX idx_backup_codes_user ON backup_codes(user_id);
    CREATE INDEX idx_ann_date ON announcements(created_at DESC, id DESC);`),
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  for (let v = db.pragma('user_version', { simple: true }); v < MIGRATIONS.length; v += 1) {
    db.transaction(() => {
      MIGRATIONS[v](db);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  if (db.prepare('SELECT COUNT(*) AS n FROM ranks').get().n === 0) seedDefaults(db);
  return db;
}
