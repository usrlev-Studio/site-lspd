// Animation d'arrivée dans l'espace agent : jouée une seule fois, juste après une connexion réussie.
// Un cookie éphémère (sans donnée, 60 s) sert de marqueur ; l'accueil de l'espace agent le lit puis l'efface.
const NAME = 'lspd_welcome';
const MAX_AGE_MS = 60_000;

const options = (config) => ({ httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/' });

export function markWelcome(req, res) {
  res.cookie(NAME, '1', { ...options(req.app.locals.config), maxAge: MAX_AGE_MS });
}

// Renvoie true si le marqueur est présent, et l'efface dans tous les cas où il existe.
export function takeWelcome(req, res) {
  const found = (req.headers.cookie ?? '').split(';').some((part) => part.trim() === `${NAME}=1`);
  if (found) res.clearCookie(NAME, options(req.app.locals.config));
  return found;
}
