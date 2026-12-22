import { Router } from 'express';
import { findUpload, UPLOAD_ID } from '../models/uploads.js';

export function mediaRoutes() {
  const router = Router();
  router.get('/media/:id', (req, res, next) => {
    const notFound = () => res.page('errors/404', { title: 'Page introuvable' }, 404);
    if (!UPLOAD_ID.test(req.params.id)) return notFound();
    const row = findUpload(req.app.locals.db, req.params.id);
    if (!row || (row.visibility !== 'public' && !req.user)) return notFound();
    // Publique : toujours revalidée (une image repassée en « agents » ne reste pas servie par un cache partagé).
    const cache = row.visibility === 'public' ? 'no-cache' : 'private, max-age=3600';
    // Le nom vient de la base, jamais de l'URL ; `root` confine le chemin et les fichiers cachés sont refusés.
    return res.sendFile(row.filename, {
      root: req.app.locals.config.uploadsDir,
      dotfiles: 'deny',
      headers: { 'Content-Type': 'image/webp', 'Cache-Control': cache, 'Content-Disposition': 'inline' },
      cacheControl: false,
    }, (err) => {
      if (!err) return undefined;
      if (res.headersSent) return undefined;
      return err.code === 'ENOENT' || err.status === 404 || err.status === 403 ? notFound() : next(err);
    });
  });
  return router;
}
