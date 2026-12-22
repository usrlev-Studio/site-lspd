import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/index.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/passwords.js';
import { createUser } from '../src/models/users.js';
import { findRankByName } from '../src/models/ranks.js';
import { generateSync, generateSecret } from 'otplib';
import { encryptSecret } from '../src/auth/totp.js';

export function makeApp({ routes, env = {} } = {}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    DB_FILE: ':memory:',
    UPLOADS_DIR: mkdtempSync(join(tmpdir(), 'lspd-uploads-')),
    COOKIE_SECURE: 'false',
    ...env,
    TOTP_ENC_KEY: randomBytes(32).toString('hex'),
  });
  const db = openDb(config.dbFile);
  const app = createApp({ db, config, routes });
  return { app, db, config };
}

let counter = 0;

export async function createTestUser(db, { rankName = 'Cadet', staff_role = null, password = 'Mot-de-passe-test-42',
  must_change_password = false } = {}) {
  counter += 1;
  const email = `agent${counter}@lspd.test`;
  const id = createUser(db, { email, first_name: 'Agent', last_name: `Test${counter}`, badge: `T${counter}`,
    rank_id: findRankByName(db, rankName).id, staff_role, password_hash: await hashPassword(password),
    must_change_password });
  return { id, email, password };
}

export const csrfFrom = (res) => /name="_csrf" value="([^"]+)"/.exec(res.text)?.[1];

// Agent supertest connecté : GET /connexion (jeton CSRF), puis POST des identifiants.
export async function loginAs(app, user) {
  const agent = request.agent(app);
  const page = await agent.get('/connexion');
  const res = await agent.post('/connexion').type('form')
    .send({ _csrf: csrfFrom(page), email: user.email, password: user.password });
  if (res.status !== 302) throw new Error(`Connexion de test échouée (${res.status})`);
  return agent;
}

// Active la 2FA directement en base ; renvoie le secret en clair pour générer des codes.
export function enrollTotp(db, config, userId) {
  const secret = generateSecret();
  db.prepare('UPDATE users SET totp_secret_enc = ? WHERE id = ?').run(encryptSecret(config.totpKey, secret), userId);
  return secret;
}

// Code TOTP valide `stepOffset` pas (30 s) avant/après maintenant.
export const totpCode = (secret, stepOffset = 0) => generateSync({ secret, epoch: Math.floor(Date.now() / 1000) + 30 * stepOffset });
