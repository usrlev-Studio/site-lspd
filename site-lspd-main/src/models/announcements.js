const PER_PAGE = 10;

// L'auteur est joint avec son grade et son rôle staff : ils servent au calcul d'autorité, jamais à l'affichage du rôle.
const SELECT = `SELECT a.*, u.first_name AS author_first_name, u.last_name AS author_last_name,
    r.name AS author_rank_name, r.position AS author_rank_position, u.staff_role AS author_staff_role
  FROM announcements a JOIN users u ON u.id = a.author_id JOIN ranks r ON r.id = u.rank_id`;

function listAnnouncements(db, { visibility, limit, offset }) {
  const where = visibility === 'public' ? "WHERE a.visibility = 'public'" : '';
  return db.prepare(`${SELECT} ${where} ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`).all(limit, offset);
}

// `?page` : entier ≥ 1 (borné), sinon 1. On lit une ligne de plus pour savoir s'il existe une page suivante.
export function announcementPage(db, visibility, rawPage) {
  const page = typeof rawPage === 'string' && /^[1-9][0-9]{0,6}$/.test(rawPage) ? Number(rawPage) : 1;
  const rows = listAnnouncements(db, { visibility, limit: PER_PAGE + 1, offset: (page - 1) * PER_PAGE });
  return { items: rows.slice(0, PER_PAGE), page, hasPrev: page > 1, hasNext: rows.length > PER_PAGE };
}

// Les dernières annonces : publiques pour l'encart Actualités de l'accueil, toutes pour l'espace agent.
export const latestAnnouncements = (db, visibility, count) => listAnnouncements(db, { visibility, limit: count, offset: 0 });

export const findAnnouncement = (db, id) => db.prepare(`${SELECT} WHERE a.id = ?`).get(id);

export function createAnnouncement(db, { title, kind, body_md, visibility, imageUploadId, authorId }) {
  const now = Date.now();
  return Number(db.prepare(`INSERT INTO announcements (title, kind, body_md, visibility, image_upload_id, author_id,
      created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(title, kind, body_md, visibility, imageUploadId, authorId, now, now).lastInsertRowid);
}

export const findAnnouncementImage = (db, id) =>
  db.prepare('SELECT image_upload_id FROM announcements WHERE id = ?').get(id);

export function updateAnnouncement(db, id, { title, kind, body_md, visibility, imageUploadId }) {
  return db.prepare(`UPDATE announcements SET title = ?, kind = ?, body_md = ?, visibility = ?, image_upload_id = ?,
      updated_at = ? WHERE id = ?`)
    .run(title, kind, body_md, visibility, imageUploadId, Date.now(), id).changes;
}

export const deleteAnnouncement = (db, id) => db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
