// Niveau d'alerte du département, affiché dans le bandeau défilant en haut de chaque page (1 = alerte maximale).
export const DEFCON_LABELS = {
  5: 'Situation normale',
  4: 'Vigilance',
  3: 'Vigilance renforcée',
  2: 'Alerte élevée',
  1: 'Alerte maximale',
};

export const DEFCON_MESSAGE_MAX = 160;

export function getDefcon(db) {
  const row = db.prepare(`SELECT d.level, d.message, d.updated_at, u.first_name AS by_first_name, u.last_name AS by_last_name
    FROM defcon d LEFT JOIN users u ON u.id = d.updated_by WHERE d.id = 1`).get();
  return { ...row, label: DEFCON_LABELS[row.level] };
}

export const setDefcon = (db, { level, message, userId }) =>
  db.prepare('UPDATE defcon SET level = ?, message = ?, updated_by = ?, updated_at = ? WHERE id = 1')
    .run(level, message, userId, Date.now());
