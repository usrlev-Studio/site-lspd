import { rmSync } from 'node:fs';
import { openDb } from '../src/db/index.js';
import { createFounder } from '../scripts/create-founder.js';
import { FOUNDER, dbFile, e2eDir } from './env.js';

// Le serveur (webServer) a déjà créé et migré la base ; on y ajoute le Founder, puis on nettoie à la fin.
export default async function globalSetup() {
  const db = openDb(dbFile());
  try {
    await createFounder(db, FOUNDER);
  } finally {
    db.close();
  }
  return () => {
    try {
      rmSync(e2eDir(), { recursive: true, force: true, maxRetries: 5 });
    } catch { /* base encore ouverte par le serveur (Windows) : dossier temporaire laissé à l'OS */ }
  };
}
