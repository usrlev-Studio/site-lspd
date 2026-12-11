import { loadConfig } from './config.js';
import { openDb } from './db/index.js';
import { createApp } from './app.js';

process.on('unhandledRejection', (reason) => console.error('unhandledRejection:', reason));
process.on('uncaughtException', (err) => console.error('uncaughtException:', err));

const config = loadConfig();
const db = openDb(config.dbFile);
const server = createApp({ db, config }).listen(config.port, config.host, () => {
  console.log(`LSPD en écoute sur http://${config.host}:${config.port}`);
});

process.on('SIGTERM', () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
});
