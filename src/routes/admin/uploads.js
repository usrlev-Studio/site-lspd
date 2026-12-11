import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { processImage } from '../../content/images.js';
import { deleteUpload } from '../../models/uploads.js';

export const IMAGE_ERROR = 'Image invalide : formats acceptés JPEG, PNG ou WebP (2 Mo maximum).';

// Traite l'image envoyée ; renvoie { filename } ou { error } si elle est refusée, {} s'il n'y en a pas.
export async function readImage(req) {
  if (!req.file) return {};
  try {
    return await processImage(req.file.buffer, { uploadsDir: req.app.locals.config.uploadsDir });
  } catch (err) {
    if (err.status === 400) return { error: IMAGE_ERROR };
    throw err;
  }
}

// Nettoyage best-effort : son propre échec ne doit jamais masquer l'erreur d'origine.
export async function discardFile(uploadsDir, filename) {
  try {
    await rm(join(uploadsDir, filename), { force: true });
  } catch (err) {
    console.error(err);
  }
}

// Après validation de la base : un fichier qui ne se supprime pas ne doit pas faire échouer l'action.
export function removeUploadQuietly(db, uploadsDir, id) {
  try {
    deleteUpload(db, uploadsDir, id);
  } catch (err) {
    console.error(err);
  }
}
