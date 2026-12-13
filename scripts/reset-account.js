import { pathToFileURL } from 'node:url';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/index.js';
import { hashPassword, validateNewPassword, generateTempPassword } from '../src/auth/passwords.js';
import { findUserByEmail, updateUser } from '../src/models/users.js';
import { findRankByName } from '../src/models/ranks.js';
import { logAudit } from '../src/models/audit.js';
import { disableTotp } from '../src/auth/totp.js';
import { ask } from './prompt.js';

export async function resetAccount(db, email, { password, resetTotp = false, rankName } = {}) {
  const user = findUserByEmail(db, email);
  if (!user) throw new Error(`Compte introuvable : ${email}`);
  const fields = { failed_logins: 0, locked_until: null };
  if (rankName) {
    const rank = findRankByName(db, rankName);
    if (!rank) throw new Error(`Grade inconnu : ${rankName}`);
    fields.rank_id = rank.id;
  }
  if (password) {
    const problem = validateNewPassword(password, { email: user.email });
    if (problem) throw new Error(problem);
    fields.password_hash = await hashPassword(password);
    fields.must_change_password = 1;
  }
  db.transaction(() => {
    updateUser(db, user.id, fields);
    if (resetTotp) disableTotp(db, user.id); // secret, dernier pas TOTP et codes de secours
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    logAudit(db, { actorId: null, action: 'account.reset', target: user.email,
      details: JSON.stringify({ password: !!password, totp: resetTotp, rank: rankName ?? null }) });
  })();
}

const FLAGS = new Set(['--password', '--temp', '--reset-totp', '--rank']);

export function parseArgs(argv) {
  const [email, ...flags] = argv;
  const opts = { resetTotp: false, ask: false, temp: false };
  for (let i = 0; i < flags.length; i++) {
    const f = flags[i];
    if (!FLAGS.has(f)) throw new Error(`Option inconnue : ${f}`);
    if (f === '--rank') {
      const value = flags[++i];
      if (!value || value.startsWith('--')) throw new Error('--rank attend un nom de grade.');
      opts.rankName = value;
    } else if (f === '--reset-totp') opts.resetTotp = true;
    else if (f === '--password') opts.ask = true;
    else opts.temp = true;
  }
  if (opts.temp && opts.ask) throw new Error('--temp et --password sont incompatibles.');
  return { email, opts };
}

async function main() {
  const { email, opts } = parseArgs(process.argv.slice(2));
  if (!email) throw new Error('Usage : npm run reset-account -- <email> [--password] [--temp] [--reset-totp] [--rank "<grade>"]');
  try { process.loadEnvFile(); } catch { /* pas de .env : variables d'environnement déjà définies */ }
  const db = openDb(loadConfig().dbFile);
  let password;
  if (opts.temp) password = generateTempPassword();
  else if (opts.ask) password = await ask('Nouveau mot de passe : ', { hidden: true });
  await resetAccount(db, email, { password, resetTotp: opts.resetTotp, rankName: opts.rankName });
  console.log('Compte mis à jour, sessions supprimées.');
  if (opts.temp) console.log(`Mot de passe temporaire (à changer à la connexion) : ${password}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(`Erreur : ${e.message}`); process.exitCode = 1; });
}
