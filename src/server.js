import { mkdirSync } from 'node:fs';
import { loadConfig } from './config.js';
import { openDb } from './db/index.js';
import { createApp } from './app.js';
import { purgeExpiredSessions } from './auth/sessions.js';

// L'état du processus n'est plus fiable : on journalise puis on s'arrête, le superviseur (Docker ou systemd) redémarre.
for (const kind of ['uncaughtException', 'unhandledRejection']) {
  process.on(kind, (err) => {
    console.error(`${kind}:`, err);
    process.exit(1);
  });
}

const config = loadConfig();
mkdirSync(config.uploadsDir, { recursive: true });
const db = openDb(config.dbFile);
const server = createApp({ db, config }).listen(config.port, config.host, () => {
  const rssMb = Math.round(process.memoryUsage().rss / 1_048_576);
  console.log(`LSPD en écoute sur http://${config.host}:${config.port} (mémoire résidente : ${rssMb} Mo)`);
});

const purgeTimer = setInterval(() => {
  try {
    purgeExpiredSessions(db);
  } catch (err) {
    console.error('purge des sessions:', err);
  }
}, 15 * 60_000).unref();

process.on('SIGTERM', () => {
  clearInterval(purgeTimer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
});
