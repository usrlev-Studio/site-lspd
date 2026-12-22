// Tous les comptes sont en @lspd.gov : on saisit l'identifiant (la partie avant le @).
// Une adresse complète reste acceptée telle quelle, en minuscules.
export const EMAIL_DOMAIN = 'lspd.gov';

export function toEmail(value) {
  if (typeof value !== 'string') return value;
  const v = value.trim().toLowerCase();
  return !v || v.includes('@') ? v : `${v}@${EMAIL_DOMAIN}`;
}

// Inverse pour l'affichage d'un formulaire : « h.ross@lspd.gov » → « h.ross » ; une autre adresse reste entière.
export const toLoginId = (email) => (email.endsWith(`@${EMAIL_DOMAIN}`) ? email.slice(0, -EMAIL_DOMAIN.length - 1) : email);
