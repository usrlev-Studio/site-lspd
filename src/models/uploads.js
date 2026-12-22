import { randomBytes } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';

export const UPLOAD_ID = /^[A-Za-z0-9_-]{22}$/;
const FILENAME = /^[A-Za-z0-9_-]{22}\.webp$/;

export function createUpload(db, { filename, visibility, uploadedBy }) {
  const id = randomBytes(16).toString('base64url');
  db.prepare('INSERT INTO uploads (id, filename, visibility, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, filename, visibility, uploadedBy ?? null, Date.now());
  return id;
}

export const findUpload = (db, id) => db.prepare('SELECT * FROM uploads WHERE id = ?').get(id);

export function setUploadVisibility(db, id, visibility) {
  db.prepare('UPDATE uploads SET visibility = ? WHERE id = ?').run(visibility, id);
}

// Ligne puis fichier ; un fichier absent ou un nom hors motif n'est pas une erreur.
export function deleteUpload(db, uploadsDir, id) {
  const row = findUpload(db, id);
  if (!row) return;
  db.prepare('DELETE FROM uploads WHERE id = ?').run(id);
  if (!FILENAME.test(row.filename)) return;
  try {
    unlinkSync(join(uploadsDir, row.filename));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}
