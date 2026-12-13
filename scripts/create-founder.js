import { pathToFileURL } from 'node:url';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/index.js';
import { hashPassword, validateNewPassword } from '../src/auth/passwords.js';
import { createUser } from '../src/models/users.js';
import { findRankByName } from '../src/models/ranks.js';
import { logAudit } from '../src/models/audit.js';
import { ask } from './prompt.js';

export async function createFounder(db, { email: rawEmail, first_name, last_name, badge, rankName, password }) {
  const email = String(rawEmail).trim().toLowerCase(); // même normalisation que le panel Comptes
  const rank = findRankByName(db, rankName);
  if (!rank) throw new Error(`Grade inconnu : ${rankName}`);
  const problem = validateNewPassword(password, { email });
  if (problem) throw new Error(problem);
  const password_hash = await hashPassword(password);
  return db.transaction(() => {
    let id;
    try {
      id = createUser(db, { email, first_name, last_name, badge, rank_id: rank.id, staff_role: 'founder',
        password_hash, must_change_password: false });
    } catch (e) {
      if (e.code === 'SQLITE_CONSTRAINT_UNIQUE' && /users[.]email/.test(e.message)) throw new Error('Email déjà utilisé.');
      if (e.code === 'SQLITE_CONSTRAINT_UNIQUE' && /users[.]badge/.test(e.message)) throw new Error('Matricule déjà utilisé.');
      throw e;
    }
    logAudit(db, { actorId: id, action: 'founder.create', target: email });
    return id;
  })();
}

async function main() {
  try { process.loadEnvFile(); } catch { /* pas de .env : variables d'environnement déjà définies */ }
  const config = loadConfig();
  const db = openDb(config.dbFile);
  const email = await ask('Email : ');
  const first_name = await ask('Prénom : ');
  const last_name = await ask('Nom : ');
  const badge = await ask('Matricule : ');
  const rankName = (await ask('Grade RP [Chief of Police] : ')) || 'Chief of Police';
  const password = await ask('Mot de passe (12 à 128 caractères) : ', { hidden: true });
  await createFounder(db, { email, first_name, last_name, badge, rankName, password });
  console.log('Compte Founder créé.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(`Erreur : ${e.message}`); process.exitCode = 1; });
}
