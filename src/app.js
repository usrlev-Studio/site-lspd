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
import { publicRoutes } from './routes/public.js';
import { adminRoutes } from './routes/admin/index.js';
import { commandRoutes } from './routes/command/index.js';
import { renderMarkdown } from './content/markdown.js';
import { multipartImage } from './content/images.js';
import { assetUrl } from './assets.js';
import { getDefcon } from './models/defcon.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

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

const TOO_LARGE = { view: 'errors/413', title: 'Contenu trop volumineux', status: 413 };
const BAD_REQUEST = { view: 'errors/400', title: 'Requête invalide', status: 400 };
const FORBIDDEN = { view: 'errors/403', title: 'Accès refusé', status: 403 };
const NOT_FOUND = { view: 'errors/404', title: 'Page introuvable', status: 404 };

// Erreur due à la requête (4xx : URI mal encodée, charset, corps trop gros, multipart invalide…) : page 403, 404 ou 413
// si son statut l'indique, sinon 400 ; null pour une erreur interne.
function clientErrorPage(err) {
  if (err instanceof multer.MulterError) return ['LIMIT_FILE_SIZE', 'LIMIT_FIELD_VALUE'].includes(err.code) ? TOO_LARGE : BAD_REQUEST;
  const status = err.status ?? err.statusCode;
  if (!Number.isInteger(status) || status < 400 || status >= 500) return null;
  return { 403: FORBIDDEN, 404: NOT_FOUND, 413: TOO_LARGE }[status] ?? BAD_REQUEST;
}

// Statuts 4xx inhabituels : une ligne, sans pile (400, 404 et 413 sont courants et non journalisés).
const QUIET_STATUSES = new Set([400, 404, 413]);
const oneLine = (text) => String(text).replace(/[\r\n]+/g, ' ').slice(0, 200);

// La page d'erreur elle-même n'a pas pu être rendue : texte brut, jamais de gabarit ni de trace.
function fallback(err, res) {
  console.error(err);
  if (!res.headersSent) res.status(500).type('text').send('Erreur interne');
}

// `routes` : hook optionnel (app) => void, appelé avant les gestionnaires d'erreurs (utilisé par les tests).
export function createApp({ db, config, routes }) {
  const app = express();
  app.locals.db = db;
  app.locals.config = config;
  app.locals.renderMarkdown = renderMarkdown;
  app.locals.asset = assetUrl(PUBLIC_DIR);
  app.locals.formatDate = (ms) => new Date(ms).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
  app.locals.formatDateTime = (ms) => new Date(ms).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
  app.set('env', config.nodeEnv);
  app.set('view cache', config.nodeEnv === 'production');
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', fileURLToPath(new URL('./views', import.meta.url)));

  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: CSP },
    // no-referrer (défaut) ferait envoyer `Origin: null` aux formulaires par les navigateurs : le contrôle CSRF les refuserait.
    referrerPolicy: { policy: 'same-origin' },
    strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true },
  }));
  // Le site n'utilise aucune de ces fonctions du navigateur : elles sont coupées.
  app.use((req, res, next) => {
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    next();
  });
  app.use(pageRenderer);
  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  // Les URL versionnées par asset() (`?v=<empreinte>`) changent avec le contenu : cache long et sans revalidation,
  // pour que la page suivante ait son CSS tout de suite (sinon Chrome annule la transition entre pages).
  // Les polices changent très rarement : 30 jours sans revalidation.
  app.use(express.static(PUBLIC_DIR, {
    setHeaders(res, filePath) {
      if (res.req.query.v) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else if (filePath.endsWith('.woff2')) res.setHeader('Cache-Control', 'public, max-age=2592000');
    },
  }));
  // Niveau DEFCON du bandeau, présent sur toutes les pages (une lecture SQLite par requête).
  app.use((req, res, next) => { res.locals.defcon = getDefcon(db); next(); });

  app.use(sessionMiddleware({ db, config }));
  app.use(exposePermissions);
  app.use(multipartImage); // multipart avant CSRF : le jeton est dans le corps
  app.use(csrfProtection);
  app.use(enforceAccountGates);

  app.use(authRoutes({ loginLimiter: createLimiter({ limit: 10 }), twoFactorLimiter: createLimiter({ limit: 10 }),
    pageLimiter: createLimiter({ limit: 60 }) }));
  app.use(publicRoutes());
  app.use(agentRoutes());
  app.use(accountRoutes());
  app.use(mediaRoutes());
  app.use(commandRoutes());
  app.use(adminRoutes());
  routes?.(app);

  app.use((req, res) => res.page('errors/404', { title: 'Page introuvable' }, 404));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const page = clientErrorPage(err);
    if (page) {
      const status = err.status ?? err.statusCode ?? page.status;
      if (!QUIET_STATUSES.has(status)) console.error(`Requête refusée (${status}) : ${oneLine(err.message)}`);
      return res.page(page.view, { title: page.title }, page.status, (renderErr) => fallback(renderErr, res));
    }
    console.error(err);
    return res.page('errors/500', { title: 'Erreur interne' }, 500, (renderErr) => fallback(renderErr, res));
  });
  return app;
}
