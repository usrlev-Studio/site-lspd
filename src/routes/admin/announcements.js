import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../authz/middleware.js';
import { authorityOf, canEditAnnouncement, hasPermission } from '../../authz/permissions.js';
import { processImage } from '../../content/images.js';
import { renderMarkdown } from '../../content/markdown.js';
import { logAudit } from '../../models/audit.js';
import { announcementPage, createAnnouncement, deleteAnnouncement, findAnnouncement, findAnnouncementImage, updateAnnouncement }
  from '../../models/announcements.js';
import { createUpload, deleteUpload, setUploadVisibility } from '../../models/uploads.js';

const ID = /^[1-9][0-9]{0,9}$/;
const BODY_MAX = 20_000;

const FormSchema = z.object({
  title: z.string('Le titre est invalide.').trim().min(1, 'Le titre est obligatoire.')
    .max(150, 'Le titre ne doit pas dépasser 150 caractères.'),
  kind: z.enum(['annonce', 'info', 'actu'], 'Le type est invalide.'),
  visibility: z.enum(['public', 'agents'], 'La visibilité est invalide.'),
  body_md: z.string('Le contenu est invalide.').trim().min(1, 'Le contenu est obligatoire.')
    .max(BODY_MAX, 'Le contenu ne doit pas dépasser 20 000 caractères.'),
});

const GONE = new Error('Annonce supprimée pendant la modification');
const KINDS = ['annonce', 'info', 'actu'];
const IMAGE_ERROR = 'Image invalide : formats acceptés JPEG, PNG ou WebP (2 Mo maximum).';

const authorOf = (a) => ({ staff_role: a.author_staff_role, rank_position: a.author_rank_position });
const canEdit = (user, a) => canEditAnnouncement(user, authorityOf(authorOf(a)), a.author_id);
// Nettoyage best-effort : son propre échec ne doit jamais masquer l'erreur d'origine.
async function discardFile(uploadsDir, filename) {
  try {
    await rm(join(uploadsDir, filename), { force: true });
  } catch (err) {
    console.error(err);
  }
}

// Charge l'annonce et vérifie les droits : 404 (id inconnu/malformé) puis 403.
function loadEditable(req, res, next) {
  const found = ID.test(req.params.id) ? findAnnouncement(req.app.locals.db, Number(req.params.id)) : undefined;
  if (!found) return res.page('errors/404', { title: 'Page introuvable' }, 404);
  if (!canEdit(req.user, found)) return res.page('errors/403', { title: 'Accès refusé' }, 403);
  req.announcement = found;
  return next();
}

function renderForm(res, { values, errors = {}, announcement = null, action }, status = 200) {
  res.page('admin/announcements/form', { title: announcement ? 'Modifier l\'annonce' : 'Nouvelle annonce',
    values, errors, announcement, action, kinds: KINDS, bodyMax: BODY_MAX }, status);
}

// Valide le formulaire ; en cas d'échec, renvoie un message par champ.
function readForm(req) {
  const body = req.body ?? {};
  const parsed = FormSchema.safeParse(body);
  const values = {
    title: typeof body.title === 'string' ? body.title : '',
    kind: typeof body.kind === 'string' ? body.kind : 'annonce',
    visibility: typeof body.visibility === 'string' ? body.visibility : 'public',
    body_md: typeof body.body_md === 'string' ? body.body_md : '',
  };
  if (parsed.success) return { data: parsed.data, values };
  const errors = {};
  for (const issue of parsed.error.issues) errors[issue.path[0]] ??= issue.message;
  return { errors, values };
}

// Traite l'image envoyée ; renvoie { filename } ou { error } si elle est refusée.
async function readImage(req) {
  if (!req.file) return {};
  try {
    return await processImage(req.file.buffer, { uploadsDir: req.app.locals.config.uploadsDir });
  } catch (err) {
    if (err.status === 400) return { error: IMAGE_ERROR };
    throw err;
  }
}

export function announcementRoutes() {
  const router = Router();
  router.use('/annonces', requirePermission('announcements.manage'));

  // L'aperçu sert aussi au formulaire des documents : annonces OU pages suffisent.
  router.use('/apercu', (req, res, next) => {
    if (!req.user) return res.redirect('/connexion');
    if (hasPermission(req.user, 'announcements.manage') || hasPermission(req.user, 'pages.manage')) return next();
    return res.page('errors/403', { title: 'Accès refusé' }, 403);
  });

  router.post('/apercu', (req, res) => {
    const md = req.body?.body_md;
    if (typeof md !== 'string' || md.length > BODY_MAX) {
      return res.status(400).json({ error: 'Contenu invalide ou trop long (20 000 caractères maximum).' });
    }
    return res.json({ html: renderMarkdown(md) });
  });

  router.get('/annonces', (req, res) => {
    const pager = announcementPage(req.app.locals.db, 'all', req.query.page);
    pager.items = pager.items.map((a) => ({ ...a, editable: canEdit(req.user, a) }));
    res.page('admin/announcements/list', { title: 'Annonces', pager, basePath: '/admin/annonces' });
  });

  router.get('/annonces/nouvelle', (req, res) => renderForm(res, {
    values: { title: '', kind: 'annonce', visibility: 'public', body_md: '' }, action: '/admin/annonces/nouvelle' }));

  router.post('/annonces/nouvelle', async (req, res) => {
    const { db, config } = req.app.locals;
    const action = '/admin/annonces/nouvelle';
    const { data, values, errors } = readForm(req);
    if (!data) return renderForm(res, { values, errors, action }, 400);
    const image = await readImage(req);
    if (image.error) return renderForm(res, { values, errors: { image: image.error }, action }, 400);
    try {
      db.transaction(() => {
        const imageUploadId = image.filename
          ? createUpload(db, { filename: image.filename, visibility: data.visibility, uploadedBy: req.user.id }) : null;
        const newId = createAnnouncement(db, { ...data, imageUploadId, authorId: req.user.id });
        logAudit(db, { actorId: req.user.id, action: 'announcement.create', target: `announcement:${newId}`,
          details: data.title, ip: req.ip });
      })();
      return res.redirect('/admin/annonces');
    } catch (err) {
      if (image.filename) await discardFile(config.uploadsDir, image.filename);
      throw err;
    }
  });

  router.get('/annonces/:id/modifier', loadEditable, (req, res) => renderForm(res, {
    values: { title: req.announcement.title, kind: req.announcement.kind, visibility: req.announcement.visibility,
      body_md: req.announcement.body_md },
    announcement: req.announcement, action: `/admin/annonces/${req.announcement.id}/modifier` }));

  router.post('/annonces/:id/modifier', loadEditable, async (req, res) => {
    const { db, config } = req.app.locals;
    const current = req.announcement;
    const action = `/admin/annonces/${current.id}/modifier`;
    const { data, values, errors } = readForm(req);
    if (!data) return renderForm(res, { values, errors, announcement: current, action }, 400);
    const image = await readImage(req);
    if (image.error) return renderForm(res, { values, errors: { image: image.error }, announcement: current, action }, 400);
    const removeImage = req.body?.remove_image === 'on';
    let outcome;
    try {
      // Relecture dans la transaction : l'annonce a pu être modifiée ou supprimée pendant le traitement de l'image.
      outcome = db.transaction(() => {
        const fresh = findAnnouncementImage(db, current.id);
        if (!fresh) throw GONE;
        const oldId = fresh.image_upload_id && (image.filename || removeImage) ? fresh.image_upload_id : null;
        let imageUploadId = oldId ? null : fresh.image_upload_id;
        if (image.filename) {
          imageUploadId = createUpload(db, { filename: image.filename, visibility: data.visibility, uploadedBy: req.user.id });
        } else if (imageUploadId && data.visibility !== current.visibility) {
          setUploadVisibility(db, imageUploadId, data.visibility);
        }
        if (!updateAnnouncement(db, current.id, { ...data, imageUploadId })) throw GONE; // annule aussi l'upload créé
        logAudit(db, { actorId: req.user.id, action: 'announcement.update', target: `announcement:${current.id}`,
          details: data.title, ip: req.ip });
        return { oldId };
      })();
    } catch (err) {
      if (image.filename) await discardFile(config.uploadsDir, image.filename);
      if (err === GONE) return res.page('errors/404', { title: 'Page introuvable' }, 404);
      throw err;
    }
    if (outcome.oldId) removeUploadQuietly(db, config.uploadsDir, outcome.oldId);
    return res.redirect('/admin/annonces');
  });

  router.post('/annonces/:id/supprimer', loadEditable, (req, res) => {
    const { db, config } = req.app.locals;
    const current = req.announcement;
    const outcome = db.transaction(() => {
      const fresh = findAnnouncementImage(db, current.id);
      if (!fresh || !deleteAnnouncement(db, current.id).changes) return null;
      logAudit(db, { actorId: req.user.id, action: 'announcement.delete', target: `announcement:${current.id}`,
        details: current.title, ip: req.ip });
      return fresh;
    })();
    if (!outcome) return res.page('errors/404', { title: 'Page introuvable' }, 404);
    if (outcome.image_upload_id) removeUploadQuietly(db, config.uploadsDir, outcome.image_upload_id);
    return res.redirect('/admin/annonces');
  });

  return router;
}

// Après validation de la base : un fichier qui ne se supprime pas ne doit pas faire échouer l'action.
function removeUploadQuietly(db, uploadsDir, id) {
  try {
    deleteUpload(db, uploadsDir, id);
  } catch (err) {
    console.error(err);
  }
}
