import { readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { openDb } from '../src/db/index.js';
import { createFounder } from '../scripts/create-founder.js';
import { FOUNDER, dbFile, e2eDir } from './env.js';

const removeQuietly = (dir) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch { /* fichier encore ouvert (Windows) : sera purgé au prochain lancement */ }
};

// Le serveur (webServer) a déjà créé et migré la base ; on y ajoute le Founder.
// Sous Windows le teardown passe avant l'arrêt du serveur : on purge donc aussi les anciens dossiers au démarrage.
export default async function globalSetup() {
  const current = basename(e2eDir());
  for (const name of readdirSync(tmpdir())) {
    if (name.startsWith('lspd-e2e-') && name !== current) removeQuietly(join(tmpdir(), name));
  }
  const db = openDb(dbFile());
  try {
    await createFounder(db, FOUNDER);
  } finally {
    db.close();
  }
  return () => removeQuietly(e2eDir());
}
