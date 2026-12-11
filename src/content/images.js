import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import multer from 'multer';
import sharp from 'sharp';

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 50, fieldSize: 200 * 1024, parts: 51, fieldNameSize: 100 },
});

const parseSingle = imageUpload.single('image');

// Multipart global, réservé aux sessions authentifiées (un anonyme n'est jamais bufferisé : le CSRF le refusera).
// Toute erreur de format multipart (hors MulterError) devient un 400 exposé, sans trace.
export function multipartImage(req, res, next) {
  if (!req.user) return next();
  return parseSingle(req, res, (err) => {
    if (!err || err instanceof multer.MulterError) return next(err);
    return next(Object.assign(new Error('Requête multipart invalide'), { status: 400, expose: true }));
  });
}

const FORMATS = new Set(['jpeg', 'png', 'webp']);

function invalidImage() {
  return Object.assign(new Error('Image invalide'), { status: 400, expose: true });
}

// Ré-encode toujours en WebP (sans métadonnées ni charge annexe) ; le nom est généré, jamais fourni par le client.
export async function processImage(buffer, { uploadsDir }) {
  let output;
  try {
    const input = sharp(buffer, { limitInputPixels: 24_000_000, failOn: 'error' });
    const { format } = await input.metadata();
    if (!FORMATS.has(format)) throw invalidImage();
    output = await input.rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 }).toBuffer();
  } catch {
    throw invalidImage();
  }
  const filename = `${randomBytes(16).toString('base64url')}.webp`;
  await writeFile(join(uploadsDir, filename), output, { flag: 'wx' });
  return { filename };
}
