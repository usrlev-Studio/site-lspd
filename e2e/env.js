import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const PORT = 3100;
export const BASE_URL = `http://127.0.0.1:${PORT}`;

// Comptes de test (aucun secret réel : base jetable).
export const FOUNDER = { email: 'founder@lspd.test', first_name: 'Frank', last_name: 'Founder', badge: 'F1',
  rankName: 'Chief of Police', password: 'Cobalt-Tulipe-Radar-4821' };
export const SERGEANT_NEW_PASSWORD = 'Violet-Lagune-Pivot-7305';

// Dossier temporaire (hors dépôt) partagé par le processus principal, le serveur et les workers via l'environnement.
export function e2eDir() {
  if (!process.env.LSPD_E2E_DIR) {
    const dir = mkdtempSync(join(tmpdir(), 'lspd-e2e-'));
    process.env.LSPD_E2E_DIR = dir;
    // Seul le processus créateur (Playwright) nettoie, à sa sortie, donc après l'arrêt du serveur (sous Windows
    // le serveur garde la base ouverte pendant le teardown). Un arrêt brutal est rattrapé par la purge de global-setup.js.
    process.on('exit', () => {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch { /* encore verrouillé : purgé au prochain lancement */ }
    });
  }
  return process.env.LSPD_E2E_DIR;
}
export const dbFile = () => join(e2eDir(), 'lspd.db');
