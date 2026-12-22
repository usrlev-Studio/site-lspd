import { readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { openDb } from '../src/db/index.js';
import { createFounder } from '../scripts/create-founder.js';
import { FOUNDER, dbFile, e2eDir } from './env.js';

// Le serveur (webServer) a déjà créé et migré la base ; on y ajoute le Founder.
// Le nettoyage du dossier courant se fait à la sortie (env.js) ; ici on purge les restes d'un arrêt brutal.
export default async function globalSetup() {
  const current = basename(e2eDir());
  for (const name of readdirSync(tmpdir())) {
    if (!name.startsWith('lspd-e2e-') || name === current) continue;
    try {
      rmSync(join(tmpdir(), name), { recursive: true, force: true, maxRetries: 5 });
    } catch { /* encore utilisé par un autre lancement */ }
  }
  const db = openDb(dbFile());
  try {
    await createFounder(db, FOUNDER);
  } finally {
    db.close();
  }
}
