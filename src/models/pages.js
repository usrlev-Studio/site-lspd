const SELECT = `SELECT p.*, r.position AS min_rank_position, r.name AS min_rank_name
  FROM pages p LEFT JOIN ranks r ON r.id = p.min_rank_id`;
const ORDER = 'ORDER BY p.sort_order, p.title COLLATE NOCASE, p.id';

export const listPages = (db) => db.prepare(`${SELECT} ${ORDER}`).all();
export const findPage = (db, id) => db.prepare(`${SELECT} WHERE p.id = ?`).get(id);
export const findPageBySlug = (db, slug) => db.prepare(`${SELECT} WHERE p.slug = ?`).get(slug);

// Minuscules, accents retirés, `a-z0-9-` uniquement, 80 caractères maximum.
export function slugify(title) {
  const slug = title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/g, '');
  return slug || 'document';
}

// Le slug n'est généré qu'à la création (URLs stables) ; collision → -2, -3…
export function createPage(db, { title, body_md, min_rank_id, sort_order, updatedBy }) {
  const base = slugify(title);
  const taken = db.prepare('SELECT 1 FROM pages WHERE slug = ?');
  let slug = base;
  for (let n = 2; taken.get(slug); n += 1) slug = `${base}-${n}`;
  const now = Date.now();
  return Number(db.prepare(`INSERT INTO pages (slug, title, body_md, min_rank_id, sort_order, updated_by, created_at,
      updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(slug, title, body_md, min_rank_id, sort_order, updatedBy, now, now).lastInsertRowid);
}

export function updatePage(db, id, { title, body_md, min_rank_id, sort_order, updatedBy }) {
  return db.prepare(`UPDATE pages SET title = ?, body_md = ?, min_rank_id = ?, sort_order = ?, updated_by = ?,
      updated_at = ? WHERE id = ?`)
    .run(title, body_md, min_rank_id, sort_order, updatedBy, Date.now(), id).changes;
}

export const deletePage = (db, id) => db.prepare('DELETE FROM pages WHERE id = ?').run(id).changes;
