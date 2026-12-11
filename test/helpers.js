import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/index.js';
import { createApp } from '../src/app.js';

export function makeApp({ routes } = {}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    DB_FILE: ':memory:',
    UPLOADS_DIR: mkdtempSync(join(tmpdir(), 'lspd-uploads-')),
    COOKIE_SECURE: 'false',
    TOTP_ENC_KEY: randomBytes(32).toString('hex'),
  });
  const db = openDb(config.dbFile);
  const app = createApp({ db, config, routes });
  return { app, db, config };
}
