const parse = (r) => (r ? { ...r, permissions: JSON.parse(r.permissions) } : undefined);

export const listRanks = (db) => db.prepare('SELECT * FROM ranks ORDER BY position').all().map(parse);
export const findRank = (db, id) => parse(db.prepare('SELECT * FROM ranks WHERE id = ?').get(id));
export const findRankByName = (db, name) => parse(db.prepare('SELECT * FROM ranks WHERE name = ?').get(name));
