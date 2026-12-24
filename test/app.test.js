import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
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
  assert.match(res.text, /class="news-box"/);
  assert.match(res.text, /Aucune actualité pour le moment/);
  assert.match(res.text, /<h1>Votre sécurité, notre devoir<\/h1>/);
  assert.match(res.text, /<h2 class="visually-hidden" id="chief-title">Le mot du Chief<\/h2>/);
  assert.match(res.text, /<figcaption class="chief-sign"><strong>Harley Ross<\/strong> <span>Chief of Police<\/span><\/figcaption>/);
  // Les liens du menu (Recrutement, Contact, Urgence : 911) pointent vers ces ancres de l'accueil.
  assert.match(res.text, /id="recrutement"/);
  assert.match(res.text, /id="contact"/);
});

test('CSS versionné par empreinte : l\'URL change avec le contenu, le fichier reste servi', async () => {
  const { app } = makeApp();
  const { text } = await request(app).get('/');
  const href = text.match(/href="(\/css\/app\.css\?v=[0-9a-f]{10})"/)?.[1];
  assert.ok(href, 'lien CSS versionné absent');
  const css = await request(app).get(href);
  assert.equal(css.status, 200);
  assert.match(css.headers['content-type'], /text\/css/);
  const expected = createHash('sha256').update(readFileSync(new URL('../public/css/app.css', import.meta.url))).digest('hex').slice(0, 10);
  assert.equal(href, `/css/app.css?v=${expected}`);
  // URL versionnée : contenu figé, mise en cache longue. Sans version : revalidation à chaque fois.
  assert.equal(css.headers['cache-control'], 'public, max-age=31536000, immutable');
  const plain = await request(app).get('/css/app.css');
  assert.equal(plain.headers['cache-control'], 'public, max-age=0');
  const img = await request(app).get('/img/logo-lspd.webp');
  assert.equal(img.headers['cache-control'], 'public, max-age=0');
});

test('la police du site est servie localement (aucune ressource externe)', async () => {
  const { app } = makeApp();
  const font = await request(app).get('/fonts/archivo-variable.woff2');
  assert.equal(font.status, 200);
  assert.equal(font.headers['content-type'], 'font/woff2');
  const css = await request(app).get('/css/app.css');
  assert.match(css.text, /url\("\/fonts\/archivo-variable\.woff2"\)/);
  for (const name of ['unbounded-variable', 'caveat-variable']) {
    assert.match(css.text, new RegExp(`url\\("/fonts/${name}\\.woff2"\\)`));
    const file = await request(app).get(`/fonts/${name}.woff2`);
    assert.equal(file.status, 200);
    assert.equal(file.headers['content-type'], 'font/woff2');
  }
  assert.doesNotMatch(css.text, /https?:\/\//);
});

test('les vues ne contiennent ni script inline ni style inline', async () => {
  const { app } = makeApp();
  const { text } = await request(app).get('/');
  // Seuls des fichiers du site, sans contenu entre les balises (la CSP refuserait tout script inline).
  const scripts = text.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) ?? [];
  assert.equal(scripts.length, (text.match(/<script\b/gi) ?? []).length);
  for (const tag of scripts) assert.match(tag, /^<script src="\/js\/[\w-]+\.js\?v=[0-9a-f]{10}"( defer)?><\/script>$/);
  assert.doesNotMatch(text, /\sstyle=/i);
  assert.doesNotMatch(text, /\son\w+=/i);
});

test('les fichiers statiques sont servis', async () => {
  const { app } = makeApp();
  assert.equal((await request(app).get('/css/app.css')).status, 200);
  assert.equal((await request(app).get('/img/logo-lspd.webp')).status, 200);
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

test('requêtes mal formées (URI, charset, encodage, trop de champs) → 4xx propre, ligne courte sans pile hors 400/404/413', async (t) => {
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
    assert.doesNotMatch(res.text, /Error|^\s+at \S/m); // ni message ni ligne de pile («   at fn (...) »)
  }
  // Les deux 415 (charset, encodage) sont journalisés en une ligne chacun, sans pile ; 400 et 413 ne le sont pas.
  assert.equal(log.mock.callCount(), 2);
  for (const call of log.mock.calls) {
    assert.equal(call.arguments.length, 1);
    assert.match(call.arguments[0], /^Requête refusée \(415\) : /);
    assert.doesNotMatch(call.arguments[0], /\n/);
  }
});

test('erreur 4xx levée par une bibliothèque : 404 → page 404 sans journal, 403 → page 403 journalisée sans pile', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const fail = (status) => () => { throw Object.assign(new Error(`refus ${status}`), { status }); };
  const { app } = makeApp({ routes: (a) => { a.get('/__404', fail(404)); a.get('/__403', fail(403)); a.get('/__409', fail(409)); } });
  const notFound = await request(app).get('/__404');
  assert.equal(notFound.status, 404);
  assert.match(notFound.text, /Page introuvable/);
  assert.equal(log.mock.callCount(), 0);
  const forbidden = await request(app).get('/__403');
  assert.equal(forbidden.status, 403);
  assert.match(forbidden.text, /Accès refusé/);
  const other = await request(app).get('/__409');
  assert.equal(other.status, 400);
  assert.match(other.text, /Requête invalide/);
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['Requête refusée (403) : refus 403'], ['Requête refusée (409) : refus 409']]);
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
      // Le bandeau DEFCON de l'en-tête lit ce niveau, qui échoue : le gabarit de la page 500 ne se rend pas.
      res.locals.defcon = new Proxy({}, { get() { throw new Error('vue cassée'); } });
      throw new Error('secret interne');
    }),
  });
  const res = await request(app).get('/__boom');
  assert.equal(res.status, 500);
  assert.equal(res.text, 'Erreur interne');
  assert.equal(log.mock.callCount(), 2);
});
