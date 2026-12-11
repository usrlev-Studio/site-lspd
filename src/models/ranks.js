const parse = (r) => (r ? { ...r, permissions: JSON.parse(r.permissions) } : undefined);

export const listRanks = (db) => db.prepare('SELECT * FROM ranks ORDER BY position').all().map(parse);
export const findRank = (db, id) => parse(db.prepare('SELECT * FROM ranks WHERE id = ?').get(id));
export const findRankByName = (db, name) => parse(db.prepare('SELECT * FROM ranks WHERE name = ?').get(name));

const nameKey = (name) => name.normalize('NFC').toLocaleLowerCase('fr');

// Unicité sans casse (accents compris), le grade `exceptId` étant exclu de la comparaison.
export const rankNameTaken = (db, name, exceptId = null) =>
  listRanks(db).some((r) => r.id !== exceptId && nameKey(r.name) === nameKey(name));

// Décale les positions de `delta` (±1) pour celles >= from ; deux temps via des valeurs négatives (UNIQUE(position)).
function shiftPositions(db, from, delta) {
  db.prepare('UPDATE ranks SET position = -(position + ?) WHERE position >= ?').run(delta, from);
  db.prepare('UPDATE ranks SET position = -position WHERE position < 0').run();
}

// Insère à `position` (numérotation avant insertion) en décalant les grades de même rang ou supérieurs.
export const createRank = (db, { name, position, permissions }) => db.transaction(() => {
  shiftPositions(db, position, 1);
  return Number(db.prepare('INSERT INTO ranks (name, position, permissions) VALUES (?, ?, ?)')
    .run(name, position, JSON.stringify(permissions)).lastInsertRowid);
})();

export const updateRank = (db, id, { name, permissions }) =>
  db.prepare('UPDATE ranks SET name = ?, permissions = ? WHERE id = ?').run(name, JSON.stringify(permissions), id).changes;

// Voisin immédiat : 'up' = position supérieure, 'down' = inférieure ; undefined en bout de hiérarchie.
export const neighborRank = (db, rank, direction) => parse(direction === 'up'
  ? db.prepare('SELECT * FROM ranks WHERE position > ? ORDER BY position LIMIT 1').get(rank.position)
  : db.prepare('SELECT * FROM ranks WHERE position < ? ORDER BY position DESC LIMIT 1').get(rank.position));

// Échange la position d'un grade avec celle de son voisin ; faux si aucun voisin.
export const moveRank = (db, id, direction) => db.transaction(() => {
  const rank = findRank(db, id);
  const other = rank && neighborRank(db, rank, direction);
  if (!other) return false;
  const setPosition = db.prepare('UPDATE ranks SET position = ? WHERE id = ?');
  setPosition.run(-1, rank.id);
  setPosition.run(rank.position, other.id);
  setPosition.run(other.position, rank.id);
  return true;
})();

// Supprime un grade : agents → targetRankId ; documents → grade immédiatement supérieur, sinon le plus haut restant.
export const deleteRank = (db, id, targetRankId) => db.transaction(() => {
  const rank = findRank(db, id);
  if (!rank || id === targetRankId || !findRank(db, targetRankId)) return false;
  const successor = db.prepare('SELECT id FROM ranks WHERE position > ? ORDER BY position LIMIT 1').get(rank.position)
    ?? db.prepare('SELECT id FROM ranks WHERE id != ? ORDER BY position DESC LIMIT 1').get(id);
  db.prepare('UPDATE users SET rank_id = ? WHERE rank_id = ?').run(targetRankId, id);
  db.prepare('UPDATE pages SET min_rank_id = ? WHERE min_rank_id = ?').run(successor.id, id);
  db.prepare('DELETE FROM ranks WHERE id = ?').run(id);
  shiftPositions(db, rank.position + 1, -1);
  return true;
})();
