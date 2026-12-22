// Configuration lue dans l'environnement (fichier bot/.env sur le serveur). Le jeton n'apparaît dans aucun message.
const SNOWFLAKE = /^\d{17,20}$/;
// Lecture locale très légère (réseau Docker interne) : un changement de DEFCON apparaît en quelques secondes.
const POLL_DEFAULT_SECONDS = 5;
const POLL_MIN_SECONDS = 5;
const POLL_MAX_SECONDS = 3600;

export function loadConfig(env) {
  const errors = [];
  const token = env.DISCORD_TOKEN?.trim();
  if (!token) errors.push('DISCORD_TOKEN est requis');
  for (const key of ['DEFCON_CHANNEL_ID', 'PATCHNOTES_CHANNEL_ID']) {
    if (!SNOWFLAKE.test(env[key]?.trim() ?? '')) errors.push(`${key} doit être un identifiant de salon Discord`);
  }
  let siteUrl;
  try {
    siteUrl = new URL(env.SITE_URL || 'http://lspd:3000');
    if (siteUrl.protocol !== 'http:' && siteUrl.protocol !== 'https:') throw new Error();
  } catch {
    errors.push('SITE_URL doit être une adresse http(s)');
  }
  if (errors.length) throw new Error(errors.join(' ; '));
  const seconds = Number.parseInt(env.POLL_SECONDS ?? '', 10);
  return {
    token,
    defconChannelId: env.DEFCON_CHANNEL_ID.trim(),
    patchnotesChannelId: env.PATCHNOTES_CHANNEL_ID.trim(),
    siteUrl: siteUrl.origin,
    stateFile: env.STATE_FILE || 'data/state.json',
    pollMs: 1000 * Math.min(POLL_MAX_SECONDS, Math.max(POLL_MIN_SECONDS, Number.isFinite(seconds) ? seconds : POLL_DEFAULT_SECONDS)),
  };
}
