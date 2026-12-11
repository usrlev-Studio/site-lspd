import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { fileURLToPath } from 'node:url';
import { pageRenderer } from './render.js';
import { sessionMiddleware } from './auth/sessions.js';
import { csrfProtection } from './auth/csrf.js';
import { enforceAccountGates, exposePermissions } from './authz/middleware.js';
import { createLimiter } from './auth/rateLimit.js';
import { authRoutes } from './auth/routes.js';
import { agentRoutes } from './routes/agent.js';
import { accountRoutes } from './routes/account.js';
import { mediaRoutes } from './routes/media.js';
import { imageUpload } from './content/images.js';

const CSP = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'"],
  'img-src': ["'self'", 'data:'],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
};

// `routes` : hook optionnel (app) => void, appelé avant les gestionnaires d'erreurs (utilisé par les tests).
export function createApp({ db, config, routes }) {
  const app = express();
  app.locals.db = db;
  app.locals.config = config;
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', fileURLToPath(new URL('./views', import.meta.url)));

  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: CSP },
    strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true },
  }));
  app.use(pageRenderer);
  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

  app.use(sessionMiddleware({ db, config }));
  app.use(exposePermissions);
  app.use(imageUpload.single('image')); // multipart avant CSRF : le jeton est dans le corps
  app.use(csrfProtection);
  app.use(enforceAccountGates);

  app.get('/', (req, res) => res.page('public/home', { title: 'Accueil' }));
  app.use(authRoutes({ loginLimiter: createLimiter({ limit: 10 }), twoFactorLimiter: createLimiter({ limit: 10 }),
    pageLimiter: createLimiter({ limit: 60 }) }));
  app.use(agentRoutes());
  app.use(accountRoutes());
  app.use(mediaRoutes());
  routes?.(app);

  app.use((req, res) => res.page('errors/404', { title: 'Page introuvable' }, 404));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (req.errorPageFailed) return res.status(500).type('text').send('Erreur interne');
    req.errorPageFailed = true;
    if (err.type === 'entity.too.large') {
      return res.page('errors/413', { title: 'Contenu trop volumineux' }, 413);
    }
    if (err instanceof multer.MulterError) {
      return err.code === 'LIMIT_FILE_SIZE'
        ? res.page('errors/413', { title: 'Contenu trop volumineux' }, 413)
        : res.page('errors/400', { title: 'Requête invalide' }, 400);
    }
    if (err.status === 400 && err.expose) return res.page('errors/400', { title: 'Requête invalide' }, 400);
    console.error(err);
    return res.page('errors/500', { title: 'Erreur interne' }, 500);
  });
  return app;
}
