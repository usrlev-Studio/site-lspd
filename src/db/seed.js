import { PERMISSIONS } from '../authz/permissions.js';

const RANK_NAMES = ['Cadet', 'Officer I', 'Officer II', 'Officer III', 'Sergeant I', 'Sergeant II', 'Lieutenant',
  'Captain', 'Commander', 'Deputy Chief', 'Assistant Chief', 'Chief of Police', 'Sécurité Intérieure'];

export function seedDefaults(db) {
  const insert = db.prepare('INSERT INTO ranks (name, position, permissions) VALUES (?, ?, ?)');
  db.transaction(() => {
    RANK_NAMES.forEach((name, i) => {
      const position = i + 1;
      insert.run(name, position, JSON.stringify(position >= 12 ? PERMISSIONS : []));
    });
  })();
}
