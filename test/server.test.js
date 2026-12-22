import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const freePort = () => new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});

// Lance `node [nodeArgs] src/server.js` (comme `npm start`) sur une base temporaire.
async function startServer(nodeArgs = []) {
  const dir = mkdtempSync(join(tmpdir(), 'lspd-server-'));
  const child = spawn(process.execPath, [...nodeArgs, 'src/server.js'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, NODE_ENV: 'production', HOST: '127.0.0.1',
      PORT: String(await freePort()), DB_FILE: join(dir, 'lspd.db'), UPLOADS_DIR: join(dir, 'uploads'),
      COOKIE_SECURE: 'false', TRUST_PROXY: 'false', TOTP_ENC_KEY: randomBytes(32).toString('hex') },
  });
  const out = { stdout: '', stderr: '' };
  child.stdout.on('data', (d) => { out.stdout += d; });
  child.stderr.on('data', (d) => { out.stderr += d; });
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  return { child, out, exited };
}

const within = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve('délai dépassé'), ms))]);

test('démarrage : la mémoire résidente est journalisée sur la ligne d\'écoute', async () => {
  const { child, out, exited } = await startServer();
  try {
    const started = Date.now();
    while (!/en écoute/.test(out.stdout) && Date.now() - started < 10_000) await new Promise((r) => setTimeout(r, 50));
    assert.match(out.stdout, /LSPD en écoute sur http:\/\/127\.0\.0\.1:\d+ \(mémoire résidente : \d+ Mo\)/);
  } finally {
    child.kill();
    await exited;
  }
});

for (const [kind, code] of [['uncaughtException', "setTimeout(() => { throw new Error('panne-test'); }, 300);"],
  ['unhandledRejection', "setTimeout(() => { Promise.reject(new Error('panne-test')); }, 300);"]]) {
  test(`${kind} : erreur journalisée puis arrêt du processus (code 1) pour redémarrage par le superviseur`, async () => {
    const { child, out, exited } = await startServer(['--import', `data:text/javascript,${encodeURIComponent(code)}`]);
    const result = await within(exited, 10_000);
    if (result === 'délai dépassé') child.kill();
    assert.equal(result, 1);
    assert.match(out.stderr, new RegExp(`${kind}: Error: panne-test`));
  });
}
