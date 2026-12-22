const TYPES = ['success', 'error'];
const MAX_TEXT = 200;

// Relit le message stocké en session ; tout contenu inattendu est ignoré.
export function parseFlash(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const value = JSON.parse(raw);
    if (TYPES.includes(value?.type) && typeof value.text === 'string' && value.text.length > 0) {
      return { type: value.type, text: value.text.slice(0, MAX_TEXT) };
    }
  } catch { /* JSON invalide : ignoré */ }
  return null;
}

// Mémorise un message pour la prochaine page affichée (jamais de secret dans `text`).
export function setFlash(req, type, text) {
  if (!req.session || !TYPES.includes(type)) return;
  const raw = JSON.stringify({ type, text: String(text).slice(0, MAX_TEXT) });
  req.app.locals.db.prepare('UPDATE sessions SET flash = ? WHERE id_hash = ?').run(raw, req.session.idHash);
  req.session.flash = raw;
}

// Expose le message aux vues (res.locals.flash) puis l'efface : il n'est affiché qu'une fois.
export function takeFlash(req, res) {
  const raw = req.session?.flash;
  if (!raw) return;
  res.locals.flash = parseFlash(raw);
  req.session.flash = null;
  req.app.locals.db.prepare('UPDATE sessions SET flash = NULL WHERE id_hash = ?').run(req.session.idHash);
}
