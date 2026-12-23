import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../authz/middleware.js';
import { setFlash } from '../../auth/flash.js';
import { logAudit } from '../../models/audit.js';
import { DEFCON_LABELS, DEFCON_MESSAGE_MAX, getDefcon, setDefcon } from '../../models/defcon.js';

const FormSchema = z.object({
  level: z.enum(['1', '2', '3', '4', '5'], 'Choisissez un niveau entre 1 et 5.'),
  // Une seule ligne : le message défile dans le bandeau.
  message: z.string('Le message est invalide.').transform((s) => s.replace(/\s+/g, ' ').trim())
    .pipe(z.string().max(DEFCON_MESSAGE_MAX, `Le message ne doit pas dépasser ${DEFCON_MESSAGE_MAX} caractères.`)),
});

function renderForm(req, res, { values, errors = {} }, status = 200) {
  res.page('command/defcon', { title: 'Niveau DEFCON', current: getDefcon(req.app.locals.db), values, errors,
    labels: DEFCON_LABELS, messageMax: DEFCON_MESSAGE_MAX }, status);
}

export function defconRoutes() {
  const router = Router();
  router.use('/defcon', requirePermission('defcon.manage'));

  router.get('/defcon', (req, res) => {
    const { level, message } = getDefcon(req.app.locals.db);
    renderForm(req, res, { values: { level: String(level), message } });
  });

  router.post('/defcon', (req, res) => {
    const { db } = req.app.locals;
    const body = req.body ?? {};
    const parsed = FormSchema.safeParse({ level: body.level, message: body.message ?? '' });
    if (!parsed.success) {
      const errors = {};
      for (const issue of parsed.error.issues) errors[issue.path[0]] ??= issue.message;
      const values = { level: typeof body.level === 'string' ? body.level : '',
        message: typeof body.message === 'string' ? body.message : '' };
      return renderForm(req, res, { values, errors }, 400);
    }
    const level = Number(parsed.data.level);
    db.transaction(() => {
      setDefcon(db, { level, message: parsed.data.message, userId: req.user.id });
      logAudit(db, { actorId: req.user.id, action: 'defcon.update', target: `defcon:${level}`,
        details: parsed.data.message || null, ip: req.ip });
    })();
    setFlash(req, 'success', `Niveau DEFCON ${level} appliqué.`);
    return res.redirect('/commandement/defcon');
  });

  return router;
}
