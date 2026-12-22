import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { makeApp, createTestUser, loginAs, csrfFrom } from './helpers.js';
import { processImage } from '../src/content/images.js';
import { createUpload, findUpload, setUploadVisibility, deleteUpload } from '../src/models/uploads.js';

const png = () => sharp({ create: { width: 40, height: 30, channels: 3, background: '#335' } }).png().toBuffer();
const NAME = /^[A-Za-z0-9_-]{22}\.webp$/;

test('PNG valide -> fichier .webp créé', async () => {
  const { config } = makeApp();
  const { filename } = await processImage(await png(), { uploadsDir: config.uploadsDir });
  assert.match(filename, NAME);
  const meta = await sharp(join(config.uploadsDir, filename)).metadata();
  assert.equal(meta.format, 'webp');
});

test('redimensionne à 1600 px max', async () => {
  const { config } = makeApp();
  const big = await sharp({ create: { width: 2400, height: 100, channels: 3, background: '#fff' } }).png().toBuffer();
  const { filename } = await processImage(big, { uploadsDir: config.uploadsDir });
  assert.equal((await sharp(join(config.uploadsDir, filename)).metadata()).width, 1600);
});

test('faux PNG (HTML) rejeté en 400 exposé, rien écrit', async () => {
  const { config } = makeApp();
  await assert.rejects(processImage(Buffer.from('<html><script>alert(1)</script></html>'), { uploadsDir: config.uploadsDir }),
    (e) => e.status === 400 && e.expose === true);
  assert.equal(readdirSync(config.uploadsDir).length, 0);
});

test('format non autorisé (GIF) rejeté', async () => {
  const { config } = makeApp();
  const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).gif().toBuffer();
  await assert.rejects(processImage(gif, { uploadsDir: config.uploadsDir }), (e) => e.status === 400);
});

test('trop de pixels rejeté', async () => {
  const { config } = makeApp();
  const huge = await sharp({ create: { width: 5000, height: 5000, channels: 3, background: '#fff' } }).png({ compressionLevel: 9 }).toBuffer();
  await assert.rejects(processImage(huge, { uploadsDir: config.uploadsDir }), (e) => e.status === 400);
});

test('charge après la fin de l\'image absente du fichier ré-encodé', async () => {
  const { config } = makeApp();
  const marker = 'CHARGE-UTILE-SECRETE-123';
  const polyglot = Buffer.concat([await png(), Buffer.from(marker)]);
  const { filename } = await processImage(polyglot, { uploadsDir: config.uploadsDir });
  assert.ok(!readFileSync(join(config.uploadsDir, filename)).includes(marker));
});

test('modèle uploads : create/find/visibilité/delete (fichier manquant toléré)', async () => {
  const { db, config } = makeApp();
  const { filename } = await processImage(await png(), { uploadsDir: config.uploadsDir });
  const id = createUpload(db, { filename, visibility: 'agents', uploadedBy: null });
  assert.match(id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(findUpload(db, id).filename, filename);
  setUploadVisibility(db, id, 'public');
  assert.equal(findUpload(db, id).visibility, 'public');
  deleteUpload(db, config.uploadsDir, id);
  assert.equal(findUpload(db, id), undefined);
  assert.equal(existsSync(join(config.uploadsDir, filename)), false);
  deleteUpload(db, config.uploadsDir, id); // déjà supprimé : pas d'erreur
  const id2 = createUpload(db, { filename: 'A'.repeat(22) + '.webp', visibility: 'public', uploadedBy: null });
  deleteUpload(db, config.uploadsDir, id2); // fichier absent : pas d'erreur
  assert.equal(findUpload(db, id2), undefined);
});

const uploadRoutes = (app) => {
  app.post('/test-upload', (req, res) => res.json({ ok: true, hasFile: !!req.file, size: req.file?.size ?? 0 }));
};

async function loggedIn(routes) {
  const ctx = makeApp({ routes });
  const agent = await loginAs(ctx.app, await createTestUser(ctx.db));
  return { agent, token: csrfFrom(await agent.get('/compte')), ...ctx };
}

test('multipart : CSRF vérifié sur le corps ; >2 Mo -> 413 ; second champ fichier -> 400', async () => {
  const { agent, token } = await loggedIn(uploadRoutes);
  const small = await png();
  assert.equal((await agent.post('/test-upload').attach('image', small, 'a.png')).status, 403);
  assert.equal((await agent.post('/test-upload').field('_csrf', 'faux').attach('image', small, 'a.png')).status, 403);
  const ok = await agent.post('/test-upload').field('_csrf', token).attach('image', small, 'a.png');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.hasFile, true);
  const big = await agent.post('/test-upload').field('_csrf', token).attach('image', Buffer.alloc(2 * 1024 * 1024 + 10), 'b.png');
  assert.equal(big.status, 413);
  const two = await agent.post('/test-upload').field('_csrf', token).attach('image', small, 'a.png').attach('autre', small, 'b.png');
  assert.equal(two.status, 400);
});

test('multipart anonyme : jamais parsé, 403 même avec un gros fichier', async () => {
  const { app } = makeApp({ routes: uploadRoutes });
  const agent = request.agent(app);
  const token = csrfFrom(await agent.get('/connexion'));
  const res = await agent.post('/test-upload').field('_csrf', token).attach('image', Buffer.alloc(2 * 1024 * 1024 + 10), 'b.png');
  assert.equal(res.status, 403);
});

test('multipart : trop de champs -> 400, champ > 200 Ko -> 413', async () => {
  const { agent, token } = await loggedIn(uploadRoutes);
  let req = agent.post('/test-upload').field('_csrf', token);
  for (let i = 0; i < 60; i += 1) req = req.field(`f${i}`, 'x');
  assert.equal((await req).status, 400);
  const fat = await agent.post('/test-upload').field('_csrf', token).field('gros', 'x'.repeat(201 * 1024));
  assert.equal(fat.status, 413);
});

test('multipart malformé (sans boundary, tronqué) -> 400', async () => {
  const { agent } = await loggedIn(uploadRoutes);
  const noBoundary = await agent.post('/test-upload').set('Content-Type', 'multipart/form-data').send('abc');
  assert.equal(noBoundary.status, 400);
  const truncated = await agent.post('/test-upload').set('Content-Type', 'multipart/form-data; boundary=xx')
    .send('--xx\r\nContent-Disposition: form-data; name="a"\r\n\r\nabc');
  assert.equal(truncated.status, 400);
});

test('EXIF retiré de la sortie', async () => {
  const { config } = makeApp();
  const withExif = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } })
    .jpeg().withExif({ IFD0: { Copyright: 'secret-gps' } }).toBuffer();
  assert.ok((await sharp(withExif).metadata()).exif);
  const { filename } = await processImage(withExif, { uploadsDir: config.uploadsDir });
  assert.equal((await sharp(join(config.uploadsDir, filename)).metadata()).exif, undefined);
});

async function mediaSetup(visibility) {
  const ctx = makeApp();
  const { filename } = await processImage(await png(), { uploadsDir: ctx.config.uploadsDir });
  const id = createUpload(ctx.db, { filename, visibility, uploadedBy: null });
  return { ...ctx, id, filename };
}

test('média agents : anonyme 404, connecté 200 image/webp', async () => {
  const { app, db, id } = await mediaSetup('agents');
  assert.equal((await request(app).get(`/media/${id}`)).status, 404);
  const agent = await loginAs(app, await createTestUser(db));
  const res = await agent.get(`/media/${id}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'image/webp');
  assert.equal(res.headers['cache-control'], 'private, max-age=3600');
  assert.match(res.headers['content-disposition'], /^inline/);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
});

test('média public : anonyme 200, cache revalidé (jamais périmé en cache partagé)', async () => {
  const { app, id } = await mediaSetup('public');
  const res = await request(app).get(`/media/${id}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers['cache-control'], 'no-cache');
});

test('média : id malformé, inconnu, fichier manquant -> 404', async () => {
  const { app, db, id } = await mediaSetup('public');
  assert.equal((await request(app).get('/media/..%2F..%2Fetc')).status, 404);
  assert.equal((await request(app).get('/media/../../etc')).status, 404);
  assert.equal((await request(app).get(`/media/${'a'.repeat(22)}`)).status, 404);
  db.prepare('DELETE FROM uploads WHERE id = ?').run(id);
  assert.equal((await request(app).get(`/media/${id}`)).status, 404);
  const id2 = createUpload(db, { filename: 'B'.repeat(22) + '.webp', visibility: 'public', uploadedBy: null });
  assert.equal((await request(app).get(`/media/${id2}`)).status, 404);
});

test('images traitées une par une, un seul fil libvips : le pic mémoire reste celui d\'une image', async () => {
  const { config } = makeApp();
  const big = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#357' } }).png().toBuffer();
  let max = 0;
  const timer = setInterval(() => { max = Math.max(max, sharp.counters().process); }, 1);
  try {
    await Promise.all([1, 2, 3, 4].map(() => processImage(big, { uploadsDir: config.uploadsDir })));
  } finally {
    clearInterval(timer);
  }
  assert.equal(readdirSync(config.uploadsDir).length, 4);
  assert.ok(max <= 1, `traitements simultanés : ${max}`);
  assert.equal(sharp.concurrency(), 1);
});
