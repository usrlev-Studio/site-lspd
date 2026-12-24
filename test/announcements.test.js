import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { makeApp, createTestUser, loginAs, csrfFrom, enrollTotp } from './helpers.js';
import { createAnnouncement } from '../src/models/announcements.js';
import { findUpload } from '../src/models/uploads.js';

const png = () => sharp({ create: { width: 40, height: 30, channels: 3, background: '#335' } }).png().toBuffer();
const BODY = { title: 'Titre test', kind: 'annonce', visibility: 'public', body_md: 'Bonjour **monde**' };

async function actor(app, db, config, opts) {
  const user = await createTestUser(db, opts);
  const agent = await loginAs(app, user); // 2FA activée après la connexion, sinon /connexion/2fa
  enrollTotp(db, config, user.id);
  return { user, agent };
}

function seedAnn(db, authorId, over = {}) {
  return createAnnouncement(db, { title: 'Seed', kind: 'info', body_md: 'corps', visibility: 'public',
    imageUploadId: null, authorId, ...over });
}

// POST multipart avec jeton CSRF pris sur `from`.
async function postMultipart(agent, from, path, fields, image) {
  const token = csrfFrom(await agent.get(from));
  let req = agent.post(path).field('_csrf', token);
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  if (image) req = req.attach('image', image, 'a.png');
  return req;
}

test('visiteur : /actualites montre les annonces publiques, pas les internes', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  seedAnn(db, u.id, { title: 'PUBLIC-UN' });
  seedAnn(db, u.id, { title: 'INTERNE-UN', visibility: 'agents' });
  const res = await request(app).get('/actualites');
  assert.equal(res.status, 200);
  assert.match(res.text, /PUBLIC-UN/);
  assert.doesNotMatch(res.text, /INTERNE-UN/);
  assert.match(res.text, /Agent Test\d+/);
  assert.match(res.text, /Cadet/);
});

test('accueil : l\'encart Actualités montre les 5 dernières annonces publiques, jamais les internes', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  const ids = [1, 2, 3, 4, 5, 6].map((i) => seedAnn(db, u.id, { title: `NEWS-${i}` }));
  seedAnn(db, u.id, { title: 'INTERNE-NEWS', visibility: 'agents' });
  const { text } = await request(app).get('/');
  assert.deepEqual([...text.matchAll(/NEWS-\d/g)].map((m) => m[0]), ['NEWS-6', 'NEWS-5', 'NEWS-4', 'NEWS-3', 'NEWS-2']);
  assert.match(text, new RegExp(`href="/annonces/${ids[5]}"`));
  assert.doesNotMatch(text, /INTERNE-NEWS|Aucune actualité/);
  assert.match(text, /<script src="\/js\/news-ticker\.js\?v=[0-9a-f]{10}" defer><\/script>/);
});

test('accueil : pas de script de rotation avec une seule actualité', async () => {
  const { app, db } = makeApp();
  seedAnn(db, (await createTestUser(db)).id, { title: 'SEULE' });
  const { text } = await request(app).get('/');
  assert.match(text, /SEULE/);
  assert.doesNotMatch(text, /news-ticker/);
  assert.equal((await request(app).get('/js/news-ticker.js')).status, 200);
});

test('/annonces/:id : interne → 404 anonyme (identique à inconnu), visible connecté', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  const id = seedAnn(db, u.id, { title: 'INTERNE-DEUX', visibility: 'agents' });
  const anon = await request(app).get(`/annonces/${id}`);
  const unknown = await request(app).get('/annonces/99999');
  assert.equal(anon.status, 404);
  assert.equal(anon.text, unknown.text);
  assert.equal((await request(app).get('/annonces/abc')).status, 404);
  const agent = await loginAs(app, u);
  const ok = await agent.get(`/annonces/${id}`);
  assert.equal(ok.status, 200);
  assert.match(ok.text, /INTERNE-DEUX/);
});

test('agent connecté voit les internes dans /agent/annonces ; anonyme redirigé', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  seedAnn(db, u.id, { title: 'PUBLIC-TROIS' });
  seedAnn(db, u.id, { title: 'INTERNE-TROIS', visibility: 'agents' });
  assert.equal((await request(app).get('/agent/annonces')).status, 302);
  const res = await (await loginAs(app, u)).get('/agent/annonces');
  assert.equal(res.status, 200);
  assert.match(res.text, /INTERNE-TROIS/);
  assert.match(res.text, /PUBLIC-TROIS/);
});

test('/agent : les 4 dernières annonces, internes comprises, avec lien vers chacune', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  const ids = [];
  for (let i = 1; i <= 5; i += 1) ids.push(seedAnn(db, u.id, { title: `ANN-${i}`, visibility: i === 5 ? 'agents' : 'public' }));
  const res = await (await loginAs(app, u)).get('/agent');
  assert.equal(res.status, 200);
  for (const i of [2, 3, 4, 5]) assert.match(res.text, new RegExp(`href="/annonces/${ids[i - 1]}"[\\s\\S]*?ANN-${i}<`));
  assert.doesNotMatch(res.text, /ANN-1</);
  assert.match(res.text, /badge-interne/);
});

test('?page invalide → page 1 ; 10 par page ; liens Précédent/Suivant', async () => {
  const { app, db } = makeApp();
  const u = await createTestUser(db);
  for (let i = 1; i <= 12; i += 1) seedAnn(db, u.id, { title: `ANN-${String(i).padStart(2, '0')}` });
  const first = await request(app).get('/actualites');
  assert.equal([...first.text.matchAll(/ANN-\d\d/g)].length >= 10, true);
  assert.match(first.text, /ANN-12/);
  assert.doesNotMatch(first.text, /ANN-01/);
  assert.match(first.text, /Suivant/);
  assert.doesNotMatch(first.text, /Précédent/);
  for (const q of ['-1', 'abc', '0', '1.5', '99999999999999']) {
    const res = await request(app).get('/actualites').query({ page: q });
    assert.equal(res.status, 200, q);
    assert.match(res.text, /ANN-12/, q);
  }
  const second = await request(app).get('/actualites?page=2');
  assert.match(second.text, /ANN-01/);
  assert.doesNotMatch(second.text, /ANN-12/);
  assert.match(second.text, /Précédent/);
  assert.doesNotMatch(second.text, /Suivant/);
});

test('Cadet → 403 sur /admin, /commandement et /commandement/annonces ; anonyme → /connexion', async () => {
  const { app, db } = makeApp();
  const agent = await loginAs(app, await createTestUser(db));
  for (const p of ['/admin', '/commandement', '/commandement/annonces']) assert.equal((await agent.get(p)).status, 403, p);
  for (const p of ['/admin', '/commandement']) {
    const res = await request(app).get(p);
    assert.equal(res.status, 302);
    assert.equal(res.headers.location, '/connexion');
  }
});

test('Commandement sans announcements.manage → 403 annonces, accueil sans Annonces', async () => {
  const { app, db, config } = makeApp();
  db.prepare("UPDATE ranks SET permissions = '[\"audit.view\"]' WHERE name = 'Sergeant I'").run();
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  const dash = await agent.get('/commandement');
  assert.equal(dash.status, 200);
  assert.doesNotMatch(dash.text, /\/commandement\/annonces/);
  assert.doesNotMatch(dash.text, /<strong>Annonces<\/strong>/);
  for (const p of ['/commandement/annonces', '/commandement/annonces/nouvelle']) assert.equal((await agent.get(p)).status, 403, p);
  const post = await agent.post('/commandement/apercu').set('x-csrf-token', csrfFrom(dash)).type('form').send({ body_md: 'x' });
  assert.equal(post.status, 403);
});

test('staff : le Commandement liste Annonces, liens Administration et Commandement dans l\'en-tête', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const dash = await agent.get('/commandement');
  assert.equal(dash.status, 200);
  assert.match(dash.text, /href="\/commandement\/annonces"/);
  assert.match(dash.text, /class="nav-menu-band nav-menu-admin" href="\/admin"/);
  assert.match(dash.text, /class="nav-menu-band nav-menu-command" href="\/commandement"/);
});

test('gradé avec une permission : lien Commandement sans Administration ; agent sans permission : aucun des deux', async () => {
  const { app, db, config } = makeApp();
  db.prepare("UPDATE ranks SET permissions = '[\"announcements.manage\"]' WHERE name = 'Sergeant I'").run();
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  const page = (await agent.get('/agent')).text;
  assert.match(page, /href="\/commandement"/);
  assert.doesNotMatch(page, /href="\/admin"/);
  const plain = (await (await loginAs(app, await createTestUser(db, { rankName: 'Captain' }))).get('/agent')).text;
  assert.doesNotMatch(plain, /href="\/commandement"|href="\/admin"/);
});

test('gestionnaire crée une annonce : Markdown rendu et nettoyé, audit_log', async () => {
  const { app, db, config } = makeApp();
  const { user, agent } = await actor(app, db, config, { staff_role: 'admin' });
  const res = await postMultipart(agent, '/commandement/annonces/nouvelle', '/commandement/annonces/nouvelle',
    { ...BODY, body_md: 'Bonjour **monde**\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1))' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/commandement/annonces');
  const row = db.prepare('SELECT * FROM announcements').get();
  assert.equal(row.author_id, user.id);
  const home = await request(app).get('/actualites');
  assert.match(home.text, /<strong>monde<\/strong>/);
  assert.doesNotMatch(home.text, /<script>alert/);
  assert.doesNotMatch(home.text, /javascript:/);
  const audit = db.prepare("SELECT * FROM audit_log WHERE action = 'announcement.create'").get();
  assert.equal(audit.target, `announcement:${row.id}`);
  assert.equal(audit.actor_id, user.id);
  assert.ok(audit.ip);
});

test('validation : titre de 10 000 caractères → 400 avec message, saisie conservée', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const res = await postMultipart(agent, '/commandement/annonces/nouvelle', '/commandement/annonces/nouvelle',
    { ...BODY, title: 'T'.repeat(10000), body_md: 'MON-CORPS-GARDE' });
  assert.equal(res.status, 400);
  assert.match(res.text, /150 caractères/);
  assert.match(res.text, /MON-CORPS-GARDE/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM announcements').get().n, 0);
  const bad = await postMultipart(agent, '/commandement/annonces/nouvelle', '/commandement/annonces/nouvelle', { ...BODY, kind: 'zzz', body_md: '' });
  assert.equal(bad.status, 400);
});

test('corps > 200 Ko en multipart → 413 page propre', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const res = await postMultipart(agent, '/commandement/annonces/nouvelle', '/commandement/annonces/nouvelle',
    { ...BODY, body_md: 'x'.repeat(210 * 1024) });
  assert.equal(res.status, 413);
  assert.match(res.text, /Contenu trop volumineux/);
});

test('un Sergeant ne peut pas modifier ni supprimer l\'annonce d\'un Chief (403)', async () => {
  const { app, db, config } = makeApp();
  const chief = await createTestUser(db, { rankName: 'Chief of Police' });
  const id = seedAnn(db, chief.id, { title: 'DU-CHIEF' });
  db.prepare("UPDATE ranks SET permissions = '[\"announcements.manage\"]' WHERE name = 'Sergeant I'").run();
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  assert.equal((await agent.get(`/commandement/annonces/${id}/modifier`)).status, 403);
  const edit = await postMultipart(agent, '/commandement/annonces', `/commandement/annonces/${id}/modifier`, { ...BODY, title: 'PIRATE' });
  assert.equal(edit.status, 403);
  const del = await agent.post(`/commandement/annonces/${id}/supprimer`).type('form').send({ _csrf: csrfFrom(await agent.get('/commandement/annonces')) });
  assert.equal(del.status, 403);
  assert.equal(db.prepare('SELECT title FROM announcements WHERE id = ?').get(id).title, 'DU-CHIEF');
  const list = await agent.get('/commandement/annonces');
  assert.doesNotMatch(list.text, new RegExp(`/commandement/annonces/${id}/modifier`));
});

test('id inconnu ou malformé → 404', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  for (const id of ['99999', '0', 'abc', '01', '1e3']) {
    assert.equal((await agent.get(`/commandement/annonces/${id}/modifier`)).status, 404, id);
  }
  const del = await agent.post('/commandement/annonces/99999/supprimer').type('form').send({ _csrf: csrfFrom(await agent.get('/commandement/annonces')) });
  assert.equal(del.status, 404);
});

test('image : visibilité suivie, public → agents rend /media/:id invisible aux anonymes', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const res = await postMultipart(agent, '/commandement/annonces/nouvelle', '/commandement/annonces/nouvelle', BODY, await png());
  assert.equal(res.status, 302);
  const ann = db.prepare('SELECT * FROM announcements').get();
  const upId = ann.image_upload_id;
  assert.ok(upId);
  assert.equal(findUpload(db, upId).visibility, 'public');
  assert.equal((await request(app).get(`/media/${upId}`)).status, 200);
  const edit = await postMultipart(agent, '/commandement/annonces', `/commandement/annonces/${ann.id}/modifier`, { ...BODY, visibility: 'agents' });
  assert.equal(edit.status, 302);
  assert.equal(findUpload(db, upId).visibility, 'agents');
  assert.equal((await request(app).get(`/media/${upId}`)).status, 404);
  assert.equal((await agent.get(`/media/${upId}`)).status, 200);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'announcement.update' AND target = ?").get(`announcement:${ann.id}`));
});

test('image : remplacement supprime l\'ancienne, « retirer » supprime, suppression d\'annonce supprime', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  await postMultipart(agent, '/commandement/annonces/nouvelle', '/commandement/annonces/nouvelle', BODY, await png());
  const ann = db.prepare('SELECT * FROM announcements').get();
  const old = findUpload(db, ann.image_upload_id);
  const oldPath = join(config.uploadsDir, old.filename);
  assert.ok(existsSync(oldPath));

  await postMultipart(agent, '/commandement/annonces', `/commandement/annonces/${ann.id}/modifier`, BODY, await png());
  const replaced = db.prepare('SELECT image_upload_id FROM announcements').get().image_upload_id;
  assert.notEqual(replaced, old.id);
  assert.equal(findUpload(db, old.id), undefined);
  assert.equal(existsSync(oldPath), false);
  const newPath = join(config.uploadsDir, findUpload(db, replaced).filename);
  assert.ok(existsSync(newPath));

  await postMultipart(agent, '/commandement/annonces', `/commandement/annonces/${ann.id}/modifier`, { ...BODY, remove_image: 'on' });
  assert.equal(db.prepare('SELECT image_upload_id FROM announcements').get().image_upload_id, null);
  assert.equal(existsSync(newPath), false);

  await postMultipart(agent, '/commandement/annonces', `/commandement/annonces/${ann.id}/modifier`, BODY, await png());
  const last = findUpload(db, db.prepare('SELECT image_upload_id FROM announcements').get().image_upload_id);
  const lastPath = join(config.uploadsDir, last.filename);
  const del = await agent.post(`/commandement/annonces/${ann.id}/supprimer`).type('form').send({ _csrf: csrfFrom(await agent.get('/commandement/annonces')) });
  assert.equal(del.status, 302);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM announcements').get().n, 0);
  assert.equal(findUpload(db, last.id), undefined);
  assert.equal(existsSync(lastPath), false);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'announcement.delete'").get());
});

test('image invalide → 400 avec message, aucune annonce créée', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const res = await postMultipart(agent, '/commandement/annonces/nouvelle', '/commandement/annonces/nouvelle', BODY, Buffer.from('<html>pas une image</html>'));
  assert.equal(res.status, 400);
  assert.match(res.text, /Image invalide/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM announcements').get().n, 0);
});

test('POST /commandement/apercu : JSON { html } nettoyé, CSRF par en-tête, > 50 000 → 400', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const token = csrfFrom(await agent.get('/commandement/annonces/nouvelle'));
  const ok = await agent.post('/commandement/apercu').set('x-csrf-token', token).type('form').send({ body_md: '**gras** <script>x</script>' });
  assert.equal(ok.status, 200);
  assert.match(ok.body.html, /<strong>gras<\/strong>/);
  assert.doesNotMatch(ok.body.html, /<script>/);
  const edge = await agent.post('/commandement/apercu').set('x-csrf-token', token).type('form').send({ body_md: 'x'.repeat(50000) });
  assert.equal(edge.status, 200);
  const big = await agent.post('/commandement/apercu').set('x-csrf-token', token).type('form').send({ body_md: 'x'.repeat(50001) });
  assert.equal(big.status, 400);
  assert.equal(typeof big.body.error, 'string');
  assert.equal((await agent.post('/commandement/apercu').type('form').send({ body_md: 'x' })).status, 403);
});

test('POST sans corps (en-tête CSRF seul) → 400, pas 500', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const token = csrfFrom(await agent.get('/commandement/annonces/nouvelle'));
  const res = await agent.post('/commandement/annonces/nouvelle').set('x-csrf-token', token);
  assert.equal(res.status, 400);
  const ann = seedAnn(db, 1);
  const edit = await agent.post(`/commandement/annonces/${ann}/modifier`).set('x-csrf-token', token);
  assert.equal(edit.status, 400);
});

test('corps blanc → 400', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const res = await postMultipart(agent, '/commandement/annonces/nouvelle', '/commandement/annonces/nouvelle', { ...BODY, body_md: '   \n  ' });
  assert.equal(res.status, 400);
  assert.match(res.text, /contenu est obligatoire/);
});

test('variantes de chemin /commandement/ANNONCES et /commandement/annonces/ → 403 sans announcements.manage', async () => {
  const { app, db, config } = makeApp();
  db.prepare("UPDATE ranks SET permissions = '[\"audit.view\"]' WHERE name = 'Sergeant I'").run();
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  for (const p of ['/commandement/ANNONCES', '/commandement/annonces/', '/Commandement/Annonces/nouvelle', '/COMMANDEMENT/APERCU']) {
    assert.equal((await agent.get(p)).status, 403, p);
  }
});

test('image traitée puis échec BDD → aucun fichier ni ligne uploads', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  db.exec("CREATE TRIGGER boom BEFORE INSERT ON announcements BEGIN SELECT RAISE(ABORT, 'boom'); END");
  const errors = console.error;
  console.error = () => {};
  let res;
  try {
    res = await postMultipart(agent, '/commandement/annonces/nouvelle', '/commandement/annonces/nouvelle', BODY, await png());
  } finally {
    console.error = errors;
  }
  assert.equal(res.status, 500);
  assert.equal(readdirSync(config.uploadsDir).length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM uploads').get().n, 0);
});

test('édition d\'une annonce supprimée entre-temps → 404, aucun orphelin ni audit', async () => {
  const { app, db, config } = makeApp();
  const { user, agent } = await actor(app, db, config, { staff_role: 'admin' });
  const id = seedAnn(db, user.id);
  const token = csrfFrom(await agent.get(`/commandement/annonces/${id}/modifier`));
  // Suppression pendant le traitement de l'image : le déclencheur supprime la ligne avant l'UPDATE.
  db.exec(`CREATE TRIGGER vanish BEFORE INSERT ON uploads BEGIN DELETE FROM announcements; END`);
  const res = await agent.post(`/commandement/annonces/${id}/modifier`).field('_csrf', token)
    .field('title', 'x').field('kind', 'info').field('visibility', 'public').field('body_md', 'y').attach('image', await png(), 'a.png');
  assert.equal(res.status, 404);
  assert.equal(readdirSync(config.uploadsDir).length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM uploads').get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'announcement.update'").get().n, 0);
});

test('modification sans nouvelle image : la visibilité de l\'image est toujours alignée sur celle de l\'annonce', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const internal = { ...BODY, visibility: 'agents' };
  assert.equal((await postMultipart(agent, '/commandement/annonces/nouvelle', '/commandement/annonces/nouvelle', internal, await png())).status, 302);
  const ann = db.prepare('SELECT * FROM announcements').get();
  db.prepare("UPDATE uploads SET visibility = 'public' WHERE id = ?").run(ann.image_upload_id); // état divergent
  const edit = await postMultipart(agent, '/commandement/annonces', `/commandement/annonces/${ann.id}/modifier`, internal);
  assert.equal(edit.status, 302);
  assert.equal(findUpload(db, ann.image_upload_id).visibility, 'agents');
  assert.equal((await request(app).get(`/media/${ann.image_upload_id}`)).status, 404);
});
