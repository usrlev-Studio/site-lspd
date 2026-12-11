import { mkdirSync } from 'node:fs';
import { loadConfig } from './config.js';
import { openDb } from './db/index.js';
import { createApp } from './app.js';
import { purgeExpiredSessions } from './auth/sessions.js';

process.on('unhandledRejection', (reason) => console.error('unhandledRejection:', reason));
process.on('uncaughtException', (err) => console.error('uncaughtException:', err));

const config = loadConfig();
mkdirSync(config.uploadsDir, { recursive: true });
const db = openDb(config.dbFile);
const server = createApp({ db, config }).listen(config.port, config.host, () => {
  console.log(`LSPD en écoute sur http://${config.host}:${config.port}`);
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
