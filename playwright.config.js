import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';
import { BASE_URL, PORT, dbFile, e2eDir } from './e2e/env.js';

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.js',
  globalSetup: './e2e/global-setup.js',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: BASE_URL, locale: 'fr-FR' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: 'npm start',
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(PORT),
      DB_FILE: dbFile(),
      UPLOADS_DIR: join(e2eDir(), 'uploads'),
      COOKIE_SECURE: 'false',
      TRUST_PROXY: 'false',
      TOTP_ENC_KEY: randomBytes(32).toString('hex'),
    },
  },
});
