import { takeFlash } from './auth/flash.js';

// Ajoute res.page(vue, locals, status) : rend la vue puis l'insère dans layout.ejs.
export function pageRenderer(req, res, next) {
  res.page = (view, locals = {}, status = 200) => {
    takeFlash(req, res);
    res.app.render(view, { ...res.locals, ...locals }, (err, body) => {
      if (err) return next(err);
      res.status(status).render('layout', { title: 'LSPD', ...locals, body });
    });
  };
  next();
}
