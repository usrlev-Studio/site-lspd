import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { makeApp, createTestUser, loginAs, csrfFrom, enrollTotp } from './helpers.js';
import { findRank, findRankByName, listRanks } from '../src/models/ranks.js';
import { createPage, findPage } from '../src/models/pages.js';
import { findUserById } from '../src/models/users.js';
import { PERMISSION_INFO, PERMISSIONS } from '../src/authz/permissions.js';

const rid = (db, name) => findRankByName(db, name).id;
const positions = (db) => listRanks(db).map((r) => r.position);
const names = (db) => listRanks(db).map((r) => r.name);

async function actor(app, db, config, opts) {
  const user = await createTestUser(db, opts);
  const agent = await loginAs(app, user);
  enrollTotp(db, config, user.id);
  return { user, agent };
}

async function post(agent, from, path, fields = {}) {
  const token = csrfFrom(await agent.get(from));
  return agent.post(path).type('form').send({ _csrf: token, ...fields });
}

const chief = (app, db, config) => actor(app, db, config, { rankName: 'Chief of Police' });
const admin = (app, db, config) => actor(app, db, config, { staff_role: 'admin' });
const create = (agent, fields) => post(agent, '/admin/grades/nouveau', '/admin/grades/nouveau', fields);

test('créer « Detective » entre Officer III et Sergeant I : positions recalculées et uniques', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await chief(app, db, config);
  const res = await create(agent, { name: '  Detective ', position: '5', permissions: ['admin.access'] });
  assert.equal(res.status, 302);
  const list = names(db);
  assert.deepEqual(list.slice(3, 6), ['Officer III', 'Detective', 'Sergeant I']);
  assert.deepEqual(positions(db), Array.from({ length: 14 }, (_, i) => i + 1));
  assert.deepEqual(findRankByName(db, 'Detective').permissions, ['admin.access']);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action = 'rank.create'").get().c, 1);
});

test('Chief ne place pas un grade à sa hauteur (403) et ne modifie pas Sécurité Intérieure', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await chief(app, db, config);
  assert.equal((await create(agent, { name: 'Haut', position: '12' })).status, 403);
  assert.equal((await create(agent, { name: 'Haut', position: '13' })).status, 403);
  assert.equal(findRankByName(db, 'Haut'), undefined);
  const si = rid(db, 'Sécurité Intérieure');
  const own = rid(db, 'Chief of Police');
  assert.equal((await agent.get(`/admin/grades/${si}/modifier`)).status, 404);
  assert.equal((await agent.get(`/admin/grades/${own}/modifier`)).status, 404);
  const list = await agent.get('/admin/grades');
  assert.equal(list.status, 200);
  assert.doesNotMatch(list.text, new RegExp(`/admin/grades/${si}/`));
  assert.match(list.text, /Sécurité Intérieure/);
  const token = csrfFrom(list);
  for (const p of ['modifier', 'monter', 'descendre', 'supprimer']) {
    const r = await agent.post(`/admin/grades/${si}/${p}`).type('form').send({ _csrf: token, name: 'X', target_rank_id: String(rid(db, 'Cadet')) });
    assert.ok([403, 404].includes(r.status), `${p} ${r.status}`);
  }
  assert.ok(findRank(db, si));
  assert.equal(findRank(db, si).name, 'Sécurité Intérieure');
});

test('permissions : non détenue → 403, inconnue (root) → 400, aucun effet', async () => {
  const { app, db, config } = makeApp();
  db.prepare("UPDATE ranks SET permissions = '[\"admin.access\",\"ranks.manage\"]' WHERE name = 'Lieutenant'").run();
  const { agent } = await actor(app, db, config, { rankName: 'Lieutenant' });
  assert.equal((await create(agent, { name: 'A', position: '2', permissions: ['users.manage'] })).status, 403);
  assert.equal((await create(agent, { name: 'A', position: '2', permissions: ['ranks.manage', 'root'] })).status, 400);
  assert.equal((await create(agent, { name: 'A', position: '2', permissions: 'root' })).status, 400);
  assert.equal(findRankByName(db, 'A'), undefined);
  const ok = await create(agent, { name: 'A', position: '2', permissions: 'ranks.manage' });
  assert.equal(ok.status, 302);
  assert.deepEqual(findRankByName(db, 'A').permissions, ['ranks.manage']);
  const id = rid(db, 'Cadet');
  const form = `/admin/grades/${id}/modifier`;
  assert.equal((await post(agent, form, form, { name: 'Cadet', permissions: ['users.manage'] })).status, 403);
  assert.equal((await post(agent, form, form, { name: 'Cadet', permissions: ['root'] })).status, 400);
  assert.deepEqual(findRank(db, id).permissions, []);
});

test('nom : vide, trop long, doublon insensible à la casse → 400 ; position hors plage → 400', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await admin(app, db, config);
  assert.equal((await create(agent, { name: '   ', position: '1' })).status, 400);
  assert.equal((await create(agent, { name: 'x'.repeat(41), position: '1' })).status, 400);
  const dup = await create(agent, { name: 'cadet', position: '1' });
  assert.equal(dup.status, 400);
  assert.match(dup.text, /déjà utilisé/);
  assert.equal((await create(agent, { name: 'Z', position: '0' })).status, 400);
  assert.equal((await create(agent, { name: 'Z', position: '15' })).status, 400);
  assert.equal((await create(agent, { name: 'Z', position: 'abc' })).status, 400);
  assert.equal((await create(agent, { name: 'Z', position: '14' })).status, 302);
  assert.equal(names(db).at(-1), 'Z');
  assert.deepEqual(positions(db), Array.from({ length: 14 }, (_, i) => i + 1));
});

test('accès : sans ranks.manage → 403 ; anonyme → 302 ; entrée « Grades » dans le panel', async () => {
  const { app, db, config } = makeApp();
  db.prepare("UPDATE ranks SET permissions = '[\"admin.access\"]' WHERE name = 'Sergeant II'").run();
  const { agent: no } = await actor(app, db, config, { rankName: 'Sergeant II' });
  assert.equal((await no.get('/admin/grades')).status, 403);
  assert.equal((await no.get('/admin/grades/nouveau')).status, 403);
  assert.doesNotMatch((await no.get('/admin')).text, /href="\/admin\/grades"/);
  const { agent: a } = await admin(app, db, config);
  assert.match((await a.get('/admin')).text, /href="\/admin\/grades"/);
  assert.equal((await request(app).get('/admin/grades')).status, 302);
});

test('modifier : nom et permissions ; les permissions non détenues sont conservées', async () => {
  const { app, db, config } = makeApp();
  db.prepare("UPDATE ranks SET permissions = '[\"admin.access\",\"ranks.manage\",\"audit.view\"]' WHERE name = 'Lieutenant'").run();
  db.prepare("UPDATE ranks SET permissions = '[\"users.manage\",\"audit.view\"]' WHERE name = 'Officer I'").run();
  const { agent } = await actor(app, db, config, { rankName: 'Lieutenant' });
  const id = rid(db, 'Officer I');
  const form = `/admin/grades/${id}/modifier`;
  const page = await agent.get(form);
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.text, /name="permissions" value="users.manage"/);
  assert.match(page.text, /name="permissions" value="audit.view"/);
  // L'acteur retire audit.view (qu'il détient) et ajoute admin.access ; users.manage reste.
  const res = await post(agent, form, form, { name: 'Officer 1', permissions: ['admin.access'] });
  assert.equal(res.status, 302);
  const r = findRank(db, id);
  assert.equal(r.name, 'Officer 1');
  assert.deepEqual([...r.permissions].sort(), ['admin.access', 'users.manage']);
  assert.equal((await post(agent, form, form, { name: 'cadet', permissions: [] })).status, 400);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action = 'rank.update'").get().c, 1);
  assert.equal((await agent.get('/admin/grades/99999/modifier')).status, 404);
});

test('monter / descendre : échange unique ; bornes sans erreur ; voisin non gérable → 403', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await chief(app, db, config);
  const id = rid(db, 'Officer II');
  const up = await post(agent, '/admin/grades', `/admin/grades/${id}/monter`);
  assert.equal(up.status, 302);
  assert.deepEqual(names(db).slice(1, 4), ['Officer I', 'Officer III', 'Officer II']);
  assert.deepEqual(positions(db), Array.from({ length: 13 }, (_, i) => i + 1));
  assert.equal((await post(agent, '/admin/grades', `/admin/grades/${id}/descendre`)).status, 302);
  assert.deepEqual(names(db).slice(1, 4), ['Officer I', 'Officer II', 'Officer III']);
  const cadet = rid(db, 'Cadet');
  assert.equal((await post(agent, '/admin/grades', `/admin/grades/${cadet}/descendre`)).status, 302);
  assert.equal(names(db)[0], 'Cadet');
  // Assistant Chief (11) monte : voisin = Chief of Police (12), non gérable.
  const ac = rid(db, 'Assistant Chief');
  assert.equal((await post(agent, '/admin/grades', `/admin/grades/${ac}/monter`)).status, 403);
  assert.equal(findRank(db, ac).position, 11);
  assert.equal((await post(agent, '/admin/grades', '/admin/grades/99999/monter')).status, 404);
  const { agent: a } = await admin(app, db, config);
  const top = rid(db, 'Sécurité Intérieure');
  assert.equal((await post(a, '/admin/grades', `/admin/grades/${top}/monter`)).status, 302);
  assert.equal(findRank(db, top).position, 13);
});

test('supprimer Officer II (2 agents) vers Officer I : agents déplacés, positions recompactées', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await chief(app, db, config);
  const a = await createTestUser(db, { rankName: 'Officer II' });
  const b = await createTestUser(db, { rankName: 'Officer II' });
  const id = rid(db, 'Officer II');
  const target = rid(db, 'Officer I');
  const page = await agent.get(`/admin/grades/${id}/supprimer`);
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.text, new RegExp(`<option value="${id}"`));
  assert.match(page.text, new RegExp(`<option value="${target}"`));
  assert.doesNotMatch(page.text, /Sécurité Intérieure/);
  const res = await post(agent, `/admin/grades/${id}/supprimer`, `/admin/grades/${id}/supprimer`, { target_rank_id: String(target) });
  assert.equal(res.status, 302);
  assert.equal(findUserById(db, a.id).rank_id, target);
  assert.equal(findUserById(db, b.id).rank_id, target);
  assert.equal(findRank(db, id), undefined);
  assert.deepEqual(positions(db), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action = 'rank.delete'").get().c, 1);
});

test('supprimer le grade minimum d\'un document : il passe au grade immédiatement supérieur', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await chief(app, db, config);
  const sg = rid(db, 'Sergeant I');
  const doc = createPage(db, { title: 'Doc', body_md: 'x', min_rank_id: sg, sort_order: 0, updatedBy: null });
  const id = rid(db, 'Sergeant I');
  const res = await post(agent, `/admin/grades/${id}/supprimer`, `/admin/grades/${id}/supprimer`, { target_rank_id: String(rid(db, 'Cadet')) });
  assert.equal(res.status, 302);
  assert.equal(findPage(db, doc).min_rank_id, rid(db, 'Sergeant II'));
});

test('supprimer le plus haut grade : documents → plus haut grade restant ; destination invalide refusée', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await admin(app, db, config);
  const top = rid(db, 'Sécurité Intérieure');
  const doc = createPage(db, { title: 'Doc', body_md: 'x', min_rank_id: top, sort_order: 0, updatedBy: null });
  const path = `/admin/grades/${top}/supprimer`;
  assert.equal((await post(agent, path, path, { target_rank_id: String(top) })).status, 400);
  assert.equal((await post(agent, path, path, { target_rank_id: '99999' })).status, 400);
  assert.equal((await post(agent, path, path, {})).status, 400);
  assert.ok(findRank(db, top));
  assert.equal((await post(agent, path, path, { target_rank_id: String(rid(db, 'Cadet')) })).status, 302);
  assert.equal(findPage(db, doc).min_rank_id, rid(db, 'Chief of Police'));
  assert.equal((await agent.get('/admin/grades/99999/supprimer')).status, 404);
});

test('supprimer : destination non gérable → 403 ; dernier grade restant → 400', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await chief(app, db, config);
  const id = rid(db, 'Cadet');
  const path = `/admin/grades/${id}/supprimer`;
  assert.equal((await post(agent, path, path, { target_rank_id: String(rid(db, 'Sécurité Intérieure')) })).status, 403);
  assert.ok(findRank(db, id));
  const { agent: a } = await admin(app, db, config);
  const keep = rid(db, 'Chief of Police');
  for (const r of listRanks(db)) {
    if (r.id === keep) continue;
    const p = `/admin/grades/${r.id}/supprimer`;
    assert.equal((await post(a, p, p, { target_rank_id: String(keep) })).status, 302, r.name);
  }
  assert.equal(listRanks(db).length, 1);
  const p = `/admin/grades/${keep}/supprimer`;
  assert.equal((await post(a, p, p, { target_rank_id: String(keep) })).status, 400);
  assert.equal(listRanks(db).length, 1);
});

test('permission retirée à un grade : 403 dès la requête suivante de l\'agent connecté', async () => {
  const { app, db, config } = makeApp();
  db.prepare("UPDATE ranks SET permissions = '[\"admin.access\",\"announcements.manage\"]' WHERE name = 'Sergeant I'").run();
  const { agent: sgt } = await actor(app, db, config, { rankName: 'Sergeant I' });
  assert.equal((await sgt.get('/admin/annonces')).status, 200);
  const { agent } = await chief(app, db, config);
  const id = rid(db, 'Sergeant I');
  const form = `/admin/grades/${id}/modifier`;
  assert.equal((await post(agent, form, form, { name: 'Sergeant I', permissions: ['admin.access'] })).status, 302);
  assert.equal((await sgt.get('/admin/annonces')).status, 403);
});

test('dernier grade : message dédié en GET et POST, avant la validation de la destination', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await admin(app, db, config);
  const keep = rid(db, 'Chief of Police');
  for (const r of listRanks(db)) {
    if (r.id === keep) continue;
    const p = `/admin/grades/${r.id}/supprimer`;
    assert.equal((await post(agent, p, p, { target_rank_id: String(keep) })).status, 302);
  }
  const p = `/admin/grades/${keep}/supprimer`;
  const get = await agent.get(p);
  assert.match(get.text, /Impossible de supprimer le dernier grade\./);
  assert.doesNotMatch(get.text, /<select/);
  const res = await post(agent, p, p, { target_rank_id: '99999' });
  assert.equal(res.status, 400);
  assert.match(res.text, /Impossible de supprimer le dernier grade\./);
  assert.equal(listRanks(db).length, 1);
});

test('nom unique sans casse ni accents de casse (Unicode) : création et renommage → 400', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await admin(app, db, config);
  assert.equal((await create(agent, { name: 'SÉCURITÉ INTÉRIEURE', position: '1' })).status, 400);
  const id = rid(db, 'Cadet');
  const form = `/admin/grades/${id}/modifier`;
  assert.equal((await post(agent, form, form, { name: 'sécurité intérieure', permissions: [] })).status, 400);
  assert.equal(findRank(db, id).name, 'Cadet');
  assert.equal((await post(agent, form, form, { name: 'CADET', permissions: [] })).status, 302);
});

test('modifier sans aucun changement : redirection, pas d\'audit', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await admin(app, db, config);
  const id = rid(db, 'Cadet');
  const form = `/admin/grades/${id}/modifier`;
  assert.equal((await post(agent, form, form, { name: 'Cadet', permissions: [] })).status, 302);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action = 'rank.update'").get().c, 0);
});

test('liste : pas de « Monter » en haut ni de « Descendre » en bas, ni vers un voisin non gérable', async () => {
  const { app, db, config } = makeApp();
  const has = (text, id, path) => text.includes(`action="/admin/grades/${id}/${path}"`);
  const { agent } = await chief(app, db, config);
  const list = (await agent.get('/admin/grades')).text;
  assert.equal(has(list, rid(db, 'Cadet'), 'descendre'), false);
  assert.equal(has(list, rid(db, 'Cadet'), 'monter'), true);
  assert.equal(has(list, rid(db, 'Assistant Chief'), 'monter'), false);
  assert.equal(has(list, rid(db, 'Assistant Chief'), 'descendre'), true);
  const { agent: a } = await admin(app, db, config);
  const all = (await a.get('/admin/grades')).text;
  assert.equal(has(all, rid(db, 'Sécurité Intérieure'), 'monter'), false);
  assert.equal(has(all, rid(db, 'Chief of Police'), 'monter'), true);
});

test('permissions affichées en français, avec leur rôle en clair', async () => {
  const { app, db, config } = makeApp();
  const { agent } = await admin(app, db, config);
  const form = (await agent.get('/admin/grades/nouveau')).text;
  for (const [perm, { label, hint }] of Object.entries(PERMISSION_INFO)) {
    assert.ok(form.includes(`value="${perm}"`), perm);
    assert.ok(form.includes(label.replaceAll("'", '&#39;')), label);
    assert.ok(form.includes(`<small class="perm-hint">${hint.replaceAll("'", '&#39;')}</small>`), perm);
  }
  assert.equal(Object.keys(PERMISSION_INFO).sort().join(), [...PERMISSIONS].sort().join());
  await create(agent, { name: 'Detective', position: '5', permissions: ['admin.access', 'audit.view'] });
  const list = (await agent.get('/admin/grades')).text;
  assert.match(list, /Accès à l&#39;administration, Consulter le journal/);
  assert.doesNotMatch(list, /admin\.access/);
});
