import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { makeApp, createTestUser, loginAs } from './helpers.js';
import { setFlash, parseFlash } from '../src/auth/flash.js';

const flashRoutes = (app) => {
  app.get('/_set', (req, res) => {
    setFlash(req, req.query.type, req.query.text);
    res.redirect('/');
  });
};

test('parseFlash : accepte success/error, rejette le reste', () => {
  assert.deepEqual(parseFlash('{"type":"success","text":"ok"}'), { type: 'success', text: 'ok' });
  assert.deepEqual(parseFlash('{"type":"error","text":"non"}'), { type: 'error', text: 'non' });
  for (const bad of [null, '', 'pas du json', '{"type":"x","text":"a"}', '{"type":"success"}',
    '{"type":"success","text":42}', '{"type":"success","text":""}', '[]', 'null']) {
    assert.equal(parseFlash(bad), null, String(bad));
  }
});

test('flash : affiché une seule fois puis effacé, texte échappé', async () => {
  const { app, db } = makeApp({ routes: flashRoutes });
  const user = await createTestUser(db);
  const agent = await loginAs(app, user);
  await agent.get('/_set').query({ type: 'success', text: '<b>Fait</b>' }).expect(302);
  const first = await agent.get('/agent');
  assert.match(first.text, /class="flash flash-success"/);
  assert.match(first.text, /&lt;b&gt;Fait&lt;\/b&gt;/);
  assert.doesNotMatch(first.text, /<b>Fait<\/b>/);
  const second = await agent.get('/agent');
  assert.doesNotMatch(second.text, /class="flash/);
  assert.equal(db.prepare('SELECT flash FROM sessions WHERE user_id = ?').get(user.id).flash, null);
});

test('flash : style erreur, type invalide ignoré, texte tronqué', async () => {
  const { app, db } = makeApp({ routes: flashRoutes });
  const agent = await loginAs(app, await createTestUser(db));
  await agent.get('/_set').query({ type: 'error', text: 'Échec' });
  assert.match((await agent.get('/agent')).text, /class="flash flash-error" role="alert"/);
  await agent.get('/_set').query({ type: 'danger', text: 'x' });
  assert.doesNotMatch((await agent.get('/agent')).text, /class="flash/);
  await agent.get('/_set').query({ type: 'success', text: 'a'.repeat(1000) });
  assert.match((await agent.get('/agent')).text, new RegExp(`flash-success[^>]*>a{200}<`));
});

test('flash : sans session, setFlash est sans effet', async () => {
  const { app } = makeApp({ routes: flashRoutes });
  const anon = await request(app).get('/_set').query({ type: 'success', text: 'x' });
  assert.equal(anon.status, 302);
  assert.doesNotMatch((await request(app).get('/')).text, /class="flash/);
});
