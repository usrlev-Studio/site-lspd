import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, createTestUser, loginAs, csrfFrom, enrollTotp } from './helpers.js';
import { findRankByName } from '../src/models/ranks.js';

async function admin() {
  const ctx = makeApp();
  const user = await createTestUser(ctx.db, { staff_role: 'admin' });
  const agent = await loginAs(ctx.app, user);
  enrollTotp(ctx.db, ctx.config, user.id);
  return { ...ctx, agent };
}

// POST puis lecture de la page suivante : renvoie le HTML de la redirection.
async function postThenFollow(agent, from, path, fields = {}) {
  const res = await agent.post(path).type('form').send({ _csrf: csrfFrom(await agent.get(from)), ...fields });
  assert.equal(res.status, 302, path);
  return (await agent.get(res.headers.location)).text;
}

const flashOf = (html) => /<p class="flash flash-(success|error)"[^>]*>([^<]*)<\/p>/.exec(html)?.slice(1);

test('flash annonces : publiée puis supprimée', async () => {
  const { agent } = await admin();
  const created = await postThenFollow(agent, '/commandement/annonces/nouvelle', '/commandement/annonces/nouvelle',
    { title: 'Flash', kind: 'info', visibility: 'public', body_md: 'Texte' });
  assert.deepEqual(flashOf(created), ['success', 'Annonce publiée.']);
  const id = /\/annonces\/(\d+)"/.exec(created)[1];
  const removed = await postThenFollow(agent, '/commandement/annonces', `/commandement/annonces/${id}/supprimer`);
  assert.deepEqual(flashOf(removed), ['success', 'Annonce supprimée.']);
});

test('flash documents : créé', async () => {
  const { agent } = await admin();
  const html = await postThenFollow(agent, '/commandement/documents/nouveau', '/commandement/documents/nouveau',
    { title: 'Doc flash', body_md: 'Contenu', min_rank_id: '', sort_order: '0' });
  assert.deepEqual(flashOf(html), ['success', 'Document créé.']);
});

test('flash comptes : désactivé', async () => {
  const { agent, db } = await admin();
  const target = await createTestUser(db);
  const html = await postThenFollow(agent, '/commandement/comptes', `/commandement/comptes/${target.id}/desactiver`);
  assert.deepEqual(flashOf(html), ['success', 'Compte désactivé.']);
});

test('flash grades : « Aucune modification. » sans changement, « Grade modifié. » sinon', async () => {
  const { agent, db } = await admin();
  const id = findRankByName(db, 'Cadet').id;
  const form = `/admin/grades/${id}/modifier`;
  assert.deepEqual(flashOf(await postThenFollow(agent, form, form, { name: 'Cadet' })), ['success', 'Aucune modification.']);
  assert.deepEqual(flashOf(await postThenFollow(agent, form, form, { name: 'Recrue' })), ['success', 'Grade modifié.']);
});

test('flash erreur : déplacer le plus haut grade vers le haut est impossible', async () => {
  const { agent, db } = await admin();
  const top = findRankByName(db, 'Sécurité Intérieure').id;
  const html = await postThenFollow(agent, '/admin/grades', `/admin/grades/${top}/monter`);
  assert.deepEqual(flashOf(html), ['error', 'Déplacement impossible.']);
  const cadet = findRankByName(db, 'Cadet').id;
  assert.deepEqual(flashOf(await postThenFollow(agent, '/admin/grades', `/admin/grades/${cadet}/monter`)),
    ['success', 'Grade déplacé.']);
});
