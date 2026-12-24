import { test, expect } from '@playwright/test';
import { generateSync } from 'otplib';
import sharp from 'sharp';
import { openDb } from '../src/db/index.js';
import { addDays, createAbsence, todayParis } from '../src/models/absences.js';
import { FOUNDER, SERGEANT_NEW_PASSWORD, dbFile } from './env.js';

const ANNOUNCEMENT_TITLE = 'Recrutement ouvert e2e';
const SECOND_TITLE = 'Fermeture de Vespucci e2e';
const SERGEANT = { login: 'sergeant', email: 'sergeant@lspd.gov', first_name: 'Sam', last_name: 'Sergeant', badge: 'S1' };
const state = {}; // données transmises d'un scénario au suivant (exécution séquentielle)

test.describe.configure({ mode: 'serial' });

// Toute erreur JS, erreur de console ou violation CSP (journalisée comme erreur) fait échouer le scénario.
let problems;
test.beforeEach(({ page }) => {
  problems = [];
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console: ${msg.text()}`); });
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
});
test.afterEach(() => {
  expect(problems, 'erreurs de console / CSP').toEqual([]);
});

async function login(page, email, password) {
  await page.goto('/connexion');
  await page.getByLabel('Identifiant', { exact: true }).fill(email);
  await page.getByLabel('Mot de passe').fill(password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForURL((url) => url.pathname !== '/connexion');
  await settle(page);
}

// Attend la fin de la transition entre pages : redimensionner pendant une transition l'interrompt (erreur de page).
async function settle(page) {
  await page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
}

test('Founder : connexion, 2FA, création d\'un Sergeant I, annonce publique avec image', async ({ page }) => {
  await login(page, FOUNDER.email, FOUNDER.password);
  await expect(page).toHaveURL(/\/compte\/2fa\/activer$/);
  const confirm = page.getByRole('dialog', { name: 'Continuer sans double authentification ?' });
  await expect(confirm).toBeHidden();
  await page.getByRole('button', { name: 'Ne pas activer' }).click();
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('button', { name: 'Continuer sans 2FA' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await page.getByRole('button', { name: 'Ne pas activer' }).click();
  await confirm.getByRole('button', { name: 'Activer maintenant' }).click();
  await expect(confirm).toBeHidden();
  await expect(page).toHaveURL(/\/compte\/2fa\/activer$/);
  const secret = (await page.locator('.totp-secret').innerText()).trim();
  await page.getByLabel('Mot de passe actuel').fill(FOUNDER.password);
  await page.getByLabel('Code à 6 chiffres').fill(generateSync({ secret }));
  await page.getByRole('button', { name: 'Activer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Double authentification activée' })).toBeVisible();
  await page.getByRole('link', { name: 'Continuer' }).click();
  await page.getByText('Mon espace', { exact: true }).click();
  await expect(page.getByRole('link', { name: 'Administration' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Commandement' }).first()).toBeVisible();

  await page.goto('/commandement/comptes/nouveau');
  await page.getByLabel('Identifiant de connexion').fill(SERGEANT.login);
  await page.getByLabel('Prénom').fill(SERGEANT.first_name);
  await page.getByLabel('Nom', { exact: true }).fill(SERGEANT.last_name);
  await page.getByLabel('Matricule').fill(SERGEANT.badge);
  await page.getByLabel('Grade').selectOption({ label: 'Sergeant I' });
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('heading', { name: 'Mot de passe temporaire' })).toBeVisible();
  state.tempPassword = (await page.locator('.temp-password code').innerText()).trim();

  await page.goto('/commandement/annonces/nouvelle');
  await page.getByLabel('Titre').fill(ANNOUNCEMENT_TITLE);
  await page.getByLabel('Visibilité').selectOption('public');
  await page.getByLabel('Contenu (Markdown)').fill('Le **LSPD** recrute de nouveaux cadets.');
  const png = await sharp({ create: { width: 64, height: 40, channels: 3, background: '#3b82f6' } }).png().toBuffer();
  await page.getByLabel(/Image \(optionnelle/).setInputFiles({ name: 'image.png', mimeType: 'image/png', buffer: png });
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page).toHaveURL(/\/commandement\/annonces$/);
  await expect(page.getByRole('status')).toHaveText('Annonce publiée.');
  await page.reload();
  await expect(page.locator('.flash')).toHaveCount(0);

  await page.goto('/commandement/annonces/nouvelle');
  await page.getByLabel('Titre').fill(SECOND_TITLE);
  await page.getByLabel('Visibilité').selectOption('public');
  await page.getByLabel('Contenu (Markdown)').fill('Travaux ce week-end.');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page).toHaveURL(/\/commandement\/annonces$/);

  await page.goto('/actualites');
  const card = page.locator('article', { hasText: ANNOUNCEMENT_TITLE });
  await expect(card).toBeVisible();
  await expect(card.locator('img.announcement-image')).toBeVisible();
  expect(await card.locator('img').evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);

  // Administration et Commandement sur petit écran : pas de défilement horizontal.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/admin', '/admin/grades', '/commandement', '/commandement/annonces', '/commandement/comptes',
    '/commandement/documents', '/commandement/journal', '/commandement/defcon', '/commandement/absences',
    '/commandement/absences/planning', '/commandement/annonces/nouvelle']) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true);
  }
});

test('visiteur : accueil, encart Actualités puis détail d\'une annonce publique', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Votre sécurité, notre devoir' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Administration' })).toHaveCount(0);
  // Encart : une seule actualité visible à la fois (la plus récente d'abord), flèches pour naviguer.
  const news = page.getByRole('region', { name: 'Actualités' });
  await expect(news.getByRole('link', { name: SECOND_TITLE })).toBeVisible();
  await expect(news.getByRole('link', { name: ANNOUNCEMENT_TITLE })).toBeHidden();
  await news.getByRole('button', { name: 'Actualité suivante' }).click();
  await expect(news.getByRole('link', { name: ANNOUNCEMENT_TITLE })).toBeVisible();
  await expect(news.getByRole('link', { name: SECOND_TITLE })).toBeHidden();
  await page.getByRole('link', { name: 'Toutes les actualités' }).click();
  await expect(page).toHaveURL(/\/actualites$/);
  await page.getByRole('link', { name: ANNOUNCEMENT_TITLE }).click();
  await expect(page).toHaveURL(/\/annonces\/\d+$/);
  await expect(page.getByText('Le LSPD recrute de nouveaux cadets.')).toBeVisible();
});

test('balayage : aucun vers la page où l\'on est déjà, sinon dans le sens de la navigation', async ({ page }) => {
  // Note chaque affichage de page : sans transition, transition sautée, ou balayage avec ses types (« back »).
  await page.addInitScript(() => {
    addEventListener('pagereveal', (event) => {
      const note = (value) => sessionStorage.setItem('vt', JSON.stringify([...JSON.parse(sessionStorage.getItem('vt') ?? '[]'), value]));
      if (!event.viewTransition) return note('aucune');
      event.viewTransition.ready.then(() => note([...event.viewTransition.types].join(',') || 'balayage'), () => note('sautée'));
    });
  });
  const reveals = async (count) => {
    await page.waitForFunction((n) => JSON.parse(sessionStorage.getItem('vt') ?? '[]').length === n, count);
    await settle(page);
    return page.evaluate(() => JSON.parse(sessionStorage.getItem('vt')));
  };
  const nav = (name) => page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name, exact: true });
  await page.goto('/');
  await reveals(1);
  await nav('Accueil').click();
  await reveals(2);
  await nav('Recrutement').click(); // ancre sur la même page : pas de rechargement
  await nav('Accueil').click(); // « /#recrutement » → « / » : rechargement de la même page
  await reveals(3);
  await nav('Actualités').click();
  await reveals(4);
  await nav('Actualités').click();
  await reveals(5);
  await page.goBack();
  expect(await reveals(6)).toEqual(['aucune', 'sautée', 'sautée', 'balayage', 'sautée', 'back']);
});

test('Sergeant : première connexion, mot de passe changé, hiérarchie, documents, ni Administration ni Commandement', async ({ page }) => {
  await login(page, SERGEANT.login, state.tempPassword);
  await expect(page).toHaveURL(/\/compte\/mot-de-passe$/);
  await page.getByLabel('Nouveau mot de passe (12 caractères minimum)').fill(SERGEANT_NEW_PASSWORD);
  await page.getByLabel('Confirmer le nouveau mot de passe').fill(SERGEANT_NEW_PASSWORD);
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page).toHaveURL(/\/compte$/);
  await expect(page.getByRole('status')).toContainText('Mot de passe modifié');

  await page.goto('/agent');
  await expect(page.getByRole('link', { name: 'Hiérarchie' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Administration' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Commandement' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Hiérarchie' }).click();
  await expect(page.getByRole('heading', { name: 'Hiérarchie' })).toBeVisible();
  await expect(page.getByText('Sam Sergeant')).toBeVisible();

  await page.goto('/agent');
  await page.getByRole('link', { name: 'Documents' }).click();
  await expect(page).toHaveURL(/[/]agent[/]documents$/);
  await page.getByRole('link', { name: 'Droits Miranda' }).click();
  await expect(page.getByRole('heading', { name: 'Droits Miranda' })).toBeVisible();
  expect((await page.request.get('/admin')).status()).toBe(403);
  expect((await page.request.get('/commandement')).status()).toBe(403);
});

test.describe('affichage mobile 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  const noHorizontalScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  test('menu utilisable et pas de défilement horizontal', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Connexion' })).toBeHidden();
    await page.getByText('Menu', { exact: true }).click();
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Connexion' })).toBeVisible();
    for (const path of ['/', '/actualites', '/connexion']) {
      await page.goto(path);
      expect(await noHorizontalScroll(page), path).toBe(true);
    }

    await login(page, SERGEANT.login, SERGEANT_NEW_PASSWORD);
    await expect(page).toHaveURL(/\/agent$/);
    await page.getByText('Menu', { exact: true }).click();
    const nav = page.getByRole('navigation', { name: 'Navigation principale' });
    await nav.getByText('Mon espace', { exact: true }).click();
    await nav.getByRole('link', { name: 'Mon compte' }).click();
    await expect(page).toHaveURL(/\/compte$/);
    for (const path of ['/agent', '/agent/hierarchie', '/agent/documents', '/agent/annonces', '/compte']) {
      await page.goto(path);
      expect(await noHorizontalScroll(page), path).toBe(true);
    }
  });
});

test.describe('absences : mes demandes pour tous, planning au Commandement pour les gestionnaires', () => {
  test('sans permission : pas de planning ; gestionnaire : tableau sur grand écran, liste sur mobile', async ({ page }) => {
    const db = openDb(dbFile());
    let rankId;
    try {
      const user = db.prepare('SELECT id, rank_id FROM users WHERE email = ?').get(SERGEANT.email);
      rankId = user.rank_id;
      createAbsence(db, { userId: user.id, start: todayParis(), end: addDays(todayParis(), 2), reason: 'Motif privé e2e', status: 'approved' });
    } finally {
      db.close();
    }
    await login(page, SERGEANT.login, SERGEANT_NEW_PASSWORD);
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/agent/absences');
    await expect(page.getByRole('heading', { name: 'Déclarer une absence' })).toBeVisible();
    await expect(page.getByText('Motif privé e2e').first()).toBeVisible(); // « Mes absences » : le motif reste visible de l'auteur
    await expect(page.getByRole('link', { name: 'Planning' })).toHaveCount(0);

    const grant = openDb(dbFile());
    try {
      const perms = JSON.parse(grant.prepare('SELECT permissions FROM ranks WHERE id = ?').pluck().get(rankId));
      grant.prepare('UPDATE ranks SET permissions = ? WHERE id = ?').run(JSON.stringify([...perms, 'absences.manage']), rankId);
    } finally {
      grant.close();
    }
    await page.goto('/agent');
    await page.getByRole('link', { name: 'Commandement' }).first().click();
    await expect(page).toHaveURL(/\/commandement$/);
    await page.getByRole('link', { name: /^Absences/ }).click();
    await page.getByRole('link', { name: 'Planning' }).click();
    await expect(page).toHaveURL(/\/commandement\/absences\/planning$/);
    await expect(page.locator('table.planning')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Absents aujourd\'hui' })).toBeHidden();
    await settle(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('table.planning')).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Absents aujourd\'hui' })).toBeVisible();
    await expect(page.locator('.planning-list').getByText('Sam Sergeant').first()).toBeVisible();
    await expect(page.getByText('Motif privé e2e')).toHaveCount(0); // le motif n'apparaît jamais au planning
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
