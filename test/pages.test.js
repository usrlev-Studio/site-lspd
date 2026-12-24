import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { makeApp, createTestUser, loginAs, csrfFrom, enrollTotp } from './helpers.js';
import { createPage, findPageBySlug, slugify } from '../src/models/pages.js';
import { findRankByName } from '../src/models/ranks.js';

async function actor(app, db, config, opts) {
  const user = await createTestUser(db, opts);
  const agent = await loginAs(app, user);
  enrollTotp(db, config, user.id);
  return { user, agent };
}

const rankId = (db, name) => findRankByName(db, name).id;
const mkPage = (db, over = {}) => createPage(db, { title: 'Doc', body_md: 'corps', min_rank_id: null, sort_order: 0,
  updatedBy: null, ...over });

function grantPages(db, rankName) {
  db.prepare('UPDATE ranks SET permissions = ? WHERE name = ?')
    .run('["pages.manage"]', rankName);
}

async function post(agent, from, path, fields) {
  const token = csrfFrom(await agent.get(from));
  return agent.post(path).type('form').send({ _csrf: token, ...fields });
}

test('base neuve : documents « droits-miranda » et « codes-radio » présents et lisibles par un Cadet', async () => {
  const { app, db } = makeApp();
  const agent = await loginAs(app, await createTestUser(db));
  const list = await agent.get('/agent/documents');
  assert.equal(list.status, 200);
  assert.match(list.text, /Droits Miranda/);
  assert.match(list.text, /Codes radio/);
  const miranda = await agent.get('/agent/documents/droits-miranda');
  assert.equal(miranda.status, 200);
  assert.match(miranda.text, /garder le silence/);
  assert.match(miranda.text, /Avez-vous compris ces droits/);
  assert.match(miranda.text, /Mis à jour le \d/);
  const radio = await agent.get('/agent/documents/codes-radio');
  assert.equal(radio.status, 200);
  assert.match(radio.text, /<table>/);
  assert.match(radio.text, /10-4/);
  assert.match(radio.text, /Code 3/);
});

test('documents : anonyme redirigé', async () => {
  const { app } = makeApp();
  assert.equal((await request(app).get('/agent/documents')).status, 302);
  assert.equal((await request(app).get('/agent/documents/codes-radio')).status, 302);
});

test('document min Sergeant I : invisible et 404 pour un Officer I ; visible pour un Lieutenant', async () => {
  const { app, db } = makeApp();
  mkPage(db, { title: 'Secret sergent', min_rank_id: rankId(db, 'Sergeant I') });
  const low = await loginAs(app, await createTestUser(db, { rankName: 'Officer I' }));
  assert.doesNotMatch((await low.get('/agent/documents')).text, /Secret sergent/);
  const hidden = await low.get('/agent/documents/secret-sergent');
  const unknown = await low.get('/agent/documents/inconnu');
  assert.equal(hidden.status, 404);
  assert.equal(hidden.text, unknown.text);
  assert.equal((await low.get('/agent/documents/../../etc')).status, 404);
  const high = await loginAs(app, await createTestUser(db, { rankName: 'Lieutenant' }));
  assert.match((await high.get('/agent/documents')).text, /Secret sergent/);
  assert.equal((await high.get('/agent/documents/secret-sergent')).status, 200);
});

test('slug : collision → -2, -3 ; accents retirés ; titre vide de sens → document', () => {
  const { db } = makeApp();
  mkPage(db, { title: 'Procédure' });
  mkPage(db, { title: 'Procédure' });
  mkPage(db, { title: 'Procédure' });
  assert.ok(findPageBySlug(db, 'procedure'));
  assert.ok(findPageBySlug(db, 'procedure-2'));
  assert.ok(findPageBySlug(db, 'procedure-3'));
  assert.equal(slugify('Procédure d\'arrêt'), 'procedure-d-arret');
  assert.equal(slugify('!!! ???'), 'document');
  assert.equal(slugify('  --A  b-- '), 'a-b');
  assert.equal(slugify('x'.repeat(200)).length, 80);
});

test('gestionnaire crée un document, slug stable à la modification, audit', async () => {
  const { app, db, config } = makeApp();
  grantPages(db, 'Sergeant I');
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  const res = await post(agent, '/commandement/documents/nouveau', '/commandement/documents/nouveau',
    { title: 'Procédure d\'arrêt', body_md: '**gras** <script>x</script>', min_rank_id: '', sort_order: '5' });
  assert.equal(res.status, 302);
  const row = findPageBySlug(db, 'procedure-d-arret');
  assert.equal(row.sort_order, 5);
  assert.equal(row.min_rank_id, null);
  const upd = await post(agent, `/commandement/documents/${row.id}/modifier`, `/commandement/documents/${row.id}/modifier`,
    { title: 'Autre titre', body_md: 'nouveau', min_rank_id: String(rankId(db, 'Officer I')), sort_order: '' });
  assert.equal(upd.status, 302);
  const after = findPageBySlug(db, 'procedure-d-arret');
  assert.equal(after.title, 'Autre titre');
  assert.equal(after.sort_order, 0);
  assert.equal(after.min_rank_id, rankId(db, 'Officer I'));
  const page = await agent.get('/agent/documents/procedure-d-arret');
  assert.doesNotMatch(page.text, /<script>x/);
  const del = await post(agent, '/commandement/documents', `/commandement/documents/${row.id}/supprimer`, {});
  assert.equal(del.status, 302);
  assert.equal(findPageBySlug(db, 'procedure-d-arret'), undefined);
  const actions = db.prepare("SELECT action, target FROM audit_log WHERE action LIKE 'page.%' ORDER BY id").all();
  assert.deepEqual(actions.map((a) => a.action), ['page.create', 'page.update', 'page.delete']);
  assert.equal(actions[0].target, `page:${row.id}`);
});

test('gestionnaire Sergeant I ne peut pas fixer le grade minimum à Lieutenant (400) ni modifier un document min Lieutenant (404)', async () => {
  const { app, db, config } = makeApp();
  grantPages(db, 'Sergeant I');
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  const lt = rankId(db, 'Lieutenant');
  const bad = await post(agent, '/commandement/documents/nouveau', '/commandement/documents/nouveau',
    { title: 'T', body_md: 'x', min_rank_id: String(lt), sort_order: '0' });
  assert.equal(bad.status, 400);
  assert.match(bad.text, /grade minimum/);
  assert.equal(findPageBySlug(db, 't'), undefined);
  const id = mkPage(db, { title: 'Haut', min_rank_id: lt });
  const mine = mkPage(db, { title: 'Bas', min_rank_id: rankId(db, 'Sergeant I') });
  const list = await agent.get('/commandement/documents');
  assert.equal(list.status, 200);
  assert.doesNotMatch(list.text, /Haut/);
  assert.match(list.text, /Bas/);
  const form = await agent.get('/commandement/documents/nouveau');
  assert.doesNotMatch(form.text, />Lieutenant</);
  assert.match(form.text, />Sergeant I</);
  assert.equal((await agent.get(`/commandement/documents/${id}/modifier`)).status, 404);
  assert.equal((await agent.get('/commandement/documents/999/modifier')).status, 404);
  assert.equal((await agent.get('/commandement/documents/abc/modifier')).status, 404);
  const token = csrfFrom(await agent.get('/commandement/documents'));
  for (const path of [`/commandement/documents/${id}/modifier`, `/commandement/documents/${id}/supprimer`]) {
    const r = await agent.post(path).type('form').send({ _csrf: token, title: 'Pirate', body_md: 'x', min_rank_id: '' });
    assert.equal(r.status, 404, path);
  }
  assert.equal(findPageBySlug(db, 'haut').title, 'Haut');
  const upd = await agent.post(`/commandement/documents/${mine}/modifier`).type('form')
    .send({ _csrf: token, title: 'Bas', body_md: 'x', min_rank_id: String(lt) });
  assert.equal(upd.status, 400);
});

test('validation : titre, contenu, ordre, grade inconnu → 400 avec messages', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const res = await post(agent, '/commandement/documents/nouveau', '/commandement/documents/nouveau',
    { title: '   ', body_md: '', min_rank_id: '9999', sort_order: '1000' });
  assert.equal(res.status, 400);
  assert.match(res.text, /titre est obligatoire/);
  assert.match(res.text, /contenu est obligatoire/);
  assert.match(res.text, /grade minimum/);
  assert.match(res.text, /entier entre 0 et 999/);
  const big = await post(agent, '/commandement/documents/nouveau', '/commandement/documents/nouveau',
    { title: 'T', body_md: 'x'.repeat(50001), min_rank_id: '', sort_order: '0' });
  assert.equal(big.status, 400);
  const raw = await agent.post('/commandement/documents/nouveau').type('form').send({ _csrf: csrfFrom(await agent.get('/commandement/documents/nouveau')) });
  assert.equal(raw.status, 400);
});

test('accès : sans pages.manage → 403 ; apercu ouvert à pages.manage seul', async () => {
  const { app, db, config } = makeApp();
  db.prepare("UPDATE ranks SET permissions = '[\"audit.view\"]' WHERE name = 'Sergeant I'").run();
  const { agent: noPerm } = await actor(app, db, config, { rankName: 'Sergeant I' });
  assert.equal((await noPerm.get('/commandement/documents')).status, 403);
  assert.equal((await noPerm.get('/commandement/documents/nouveau')).status, 403);
  grantPages(db, 'Sergeant II');
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant II' });
  const dash = await agent.get('/commandement');
  assert.match(dash.text, /href="\/commandement\/documents"/);
  assert.doesNotMatch(dash.text, /href="\/commandement\/annonces"/);
  assert.equal((await agent.get('/commandement/annonces')).status, 403);
  const prev = await agent.post('/commandement/apercu').set('x-csrf-token', csrfFrom(dash)).type('form').send({ body_md: '**x**' });
  assert.equal(prev.status, 200);
  assert.match(prev.body.html, /<strong>x<\/strong>/);
});

test('/agent : liens ; boutons Espace Administration (staff) et Espace Commandement (gradés)', async () => {
  const { app, db, config } = makeApp();
  const plain = await (await loginAs(app, await createTestUser(db))).get('/agent');
  for (const h of ['/agent/hierarchie', '/agent/documents', '/agent/annonces', '/agent/absences']) {
    assert.match(plain.text, new RegExp(`class="quick-link" href="${h}"`));
  }
  assert.match(plain.text, /class="agent-card-foot" href="\/compte">Mon compte</);
  assert.doesNotMatch(plain.text, /agent-spaces|Espace Administration|Espace Commandement/);
  const grade = await actor(app, db, config, { rankName: 'Chief of Police' });
  const gradePage = (await grade.agent.get('/agent')).text;
  assert.match(gradePage, /class="agent-space agent-space-command" href="\/commandement">Espace Commandement</);
  assert.doesNotMatch(gradePage, /Espace Administration/);
  const { agent } = await actor(app, db, config, { staff_role: 'admin' });
  const staffPage = (await agent.get('/agent')).text;
  assert.match(staffPage, /class="agent-space agent-space-admin" href="\/admin">Espace Administration</);
  assert.match(staffPage, /class="agent-space agent-space-command" href="\/commandement">Espace Commandement</);
});

test('bornes de lecture : égalité Sergeant I, staff Admin sur Sécurité Intérieure', async () => {
  const { app, db, config } = makeApp();
  mkPage(db, { title: 'Pour sergents', min_rank_id: rankId(db, 'Sergeant I') });
  mkPage(db, { title: 'Pour intérieure', min_rank_id: rankId(db, 'Sécurité Intérieure') });
  const sgt = await loginAs(app, await createTestUser(db, { rankName: 'Sergeant I' }));
  assert.equal((await sgt.get('/agent/documents/pour-sergents')).status, 200);
  assert.equal((await sgt.get('/agent/documents/pour-interieure')).status, 404);
  const { agent: admin } = await actor(app, db, config, { staff_role: 'admin' });
  assert.equal((await admin.get('/agent/documents/pour-interieure')).status, 200);
});

test('404 admin hors autorité identique au 404 d\'un document inconnu', async () => {
  const { app, db, config } = makeApp();
  grantPages(db, 'Sergeant I');
  const id = mkPage(db, { title: 'Haut', min_rank_id: rankId(db, 'Lieutenant') });
  const { agent } = await actor(app, db, config, { rankName: 'Sergeant I' });
  const hidden = await agent.get(`/commandement/documents/${id}/modifier`);
  const unknown = await agent.get('/commandement/documents/99999/modifier');
  assert.equal(hidden.status, 404);
  assert.equal(hidden.text.replace(/value="[^"]*"/g, ''), unknown.text.replace(/value="[^"]*"/g, ''));
});

test('liste agent : ordre sort_order puis titre', async () => {
  const { app, db } = makeApp();
  mkPage(db, { title: 'Zeta', sort_order: 50 });
  mkPage(db, { title: 'Beta', sort_order: 50 });
  mkPage(db, { title: 'Omega', sort_order: 51 });
  const text = (await (await loginAs(app, await createTestUser(db))).get('/agent/documents')).text;
  const at = (t) => text.indexOf(`>${t}<`);
  assert.ok(at('Droits Miranda') < at('Codes radio'));
  assert.ok(at('Codes radio') < at('Beta'));
  assert.ok(at('Beta') < at('Zeta'));
  assert.ok(at('Zeta') < at('Omega'));
});

test('seed : codes radio sans doublon, rappel Miranda scindé', () => {
  const { db } = makeApp();
  const radio = findPageBySlug(db, 'codes-radio').body_md;
  assert.match(radio, /^## Codes radio\n/);
  assert.match(radio, /\| 10-99 \| \*\*URGENT\*\* : toutes les unités demandées \|\n\n## Codes de situation/);
  assert.match(radio, /\| Code 3 \| Urgence : gyrophares et sirène \|/);
  const meanings = [...radio.matchAll(/^\| (?:10-\d+|Code \d) \| (.+) \|$/gm)].map((m) => m[1].toLowerCase());
  assert.equal(new Set(meanings).size, meanings.length);
  assert.doesNotMatch(radio, /Suspect en garde \|/);
  const miranda = findPageBySlug(db, 'droits-miranda').body_md;
  assert.match(miranda, /garde le silence, l'interrogatoire s'arrête/);
  assert.match(miranda, /demande un avocat, l'interrogatoire s'arrête jusqu'à/);
});
