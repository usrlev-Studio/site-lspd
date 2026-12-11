import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { makeApp } from './helpers.js';

test('GET / renvoie 200 avec les en-têtes de sécurité', async () => {
  const { app } = makeApp();
  const res = await request(app).get('/');
  assert.equal(res.status, 200);
  const csp = res.headers['content-security-policy'];
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /style-src 'self'/);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-powered-by'], undefined);
  assert.match(res.headers['strict-transport-security'], /max-age=/);
  assert.match(res.text, /Aucune annonce/);
  assert.match(res.text, /SYSTÈME EN LIGNE/);
});

test('les vues ne contiennent ni script inline ni style inline', async () => {
  const { app } = makeApp();
  const { text } = await request(app).get('/');
  assert.doesNotMatch(text, /<script/i);
  assert.doesNotMatch(text, /\sstyle=/i);
  assert.doesNotMatch(text, /\son\w+=/i);
});

test('les fichiers statiques sont servis', async () => {
  const { app } = makeApp();
  assert.equal((await request(app).get('/css/app.css')).status, 200);
  assert.equal((await request(app).get('/img/badge.svg')).status, 200);
});

test('route inconnue → 404 page française', async () => {
  const { app } = makeApp();
  const res = await request(app).get('/nexiste-pas');
  assert.equal(res.status, 404);
  assert.match(res.text, /Page introuvable/);
});

test('erreur interne → 500 sans stack', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const { app } = makeApp({
    routes: (a) => a.get('/__boom', () => { throw new Error('secret interne'); }),
  });
  const res = await request(app).get('/__boom');
  assert.equal(res.status, 500);
  assert.match(res.text, /Erreur interne/);
  assert.doesNotMatch(res.text, /Error:|at |secret interne/);
  assert.equal(log.mock.callCount(), 1);
});

test('corps trop volumineux → 413 page française', async () => {
  const { app } = makeApp();
  const res = await request(app).post('/').type('form').send('a=' + 'x'.repeat(300_000));
  assert.equal(res.status, 413);
  assert.match(res.text, /Contenu trop volumineux/);
});

test('Referrer-Policy same-origin (no-referrer ferait envoyer Origin: null aux formulaires des navigateurs)', async () => {
  const { app } = makeApp();
  assert.equal((await request(app).get('/')).headers['referrer-policy'], 'same-origin');
});

test('requêtes mal formées (URI, charset, encodage, trop de champs) → 4xx propre, rien dans le journal d\'erreurs', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const { app } = makeApp();
  const form = 'application/x-www-form-urlencoded';
  const cases = [
    [() => request(app).get('/annonces/%E0%A4%A'), 400, /Requête invalide/],
    [() => request(app).get('/media/%E0'), 400, /Requête invalide/],
    [() => request(app).post('/connexion').set('Content-Type', `${form}; charset=utf-7`).send('a=b'), 400, /Requête invalide/],
    [() => request(app).post('/connexion').set('Content-Type', form).set('Content-Encoding', 'inconnu').send('a=b'), 400,
      /Requête invalide/],
    [() => request(app).post('/connexion').type('form').send(Array.from({ length: 1100 }, (_, i) => `p${i}=1`).join('&')), 413,
      /Contenu trop volumineux/],
  ];
  for (const [send, status, text] of cases) {
    const res = await send();
    assert.equal(res.status, status);
    assert.match(res.text, text);
    assert.doesNotMatch(res.text, /Error|at /);
  }
  assert.equal(log.mock.callCount(), 0);
});

test('NODE_ENV de la configuration appliqué à Express (cache des vues en production)', () => {
  const prod = makeApp({ env: { NODE_ENV: 'production' } }).app;
  assert.equal(prod.get('env'), 'production');
  assert.equal(prod.enabled('view cache'), true);
  const dev = makeApp().app;
  assert.equal(dev.get('env'), 'test');
  assert.equal(dev.enabled('view cache'), false);
});

test('la page d\'erreur elle-même échoue → texte « Erreur interne », ni gabarit ni trace, erreurs journalisées', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const { app } = makeApp({
    routes: (a) => a.get('/__boom', (req, res) => {
      res.locals.user = {}; // l'en-tête appelle alors can(), qui échoue : le gabarit de la page 500 ne se rend pas
      res.locals.can = () => { throw new Error('vue cassée'); };
      throw new Error('secret interne');
    }),
  });
  const res = await request(app).get('/__boom');
  assert.equal(res.status, 500);
  assert.equal(res.text, 'Erreur interne');
  assert.equal(log.mock.callCount(), 2);
});
