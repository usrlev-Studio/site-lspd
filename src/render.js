import { takeFlash } from './auth/flash.js';

// Ajoute res.page(vue, locals, status, fail) : rend la vue puis l'insère dans layout.ejs.
// Tout échec (flash, vue, gabarit) est remis à `fail` (par défaut le gestionnaire d'erreurs), jamais à Express.
export function pageRenderer(req, res, next) {
  res.page = (view, locals = {}, status = 200, fail = next) => {
    try {
      takeFlash(req, res);
    } catch (err) {
      return fail(err);
    }
    return res.app.render(view, { ...res.locals, ...locals }, (err, body) => {
      if (err) return fail(err);
      return res.app.render('layout', { ...res.locals, title: 'LSPD', ...locals, body }, (layoutErr, html) => {
        if (layoutErr) return fail(layoutErr);
        return res.status(status).send(html);
      });
    });
  };
  next();
}
