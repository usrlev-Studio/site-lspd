import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, SCHEMA_VERSION } from '../src/db/index.js';
import { createUser } from '../src/models/users.js';
import { findRankByName } from '../src/models/ranks.js';
import { todayParis, daysBetween, parseMonth, hasOverlap, createAbsence, findAbsence, listOwnAbsences,
  listApprovedInRange, listForManagers, decideAbsence, updateAbsence, deleteAbsence, addDays, planningRows, monthKey, monthLabel,
  validateAbsence, formatDay } from '../src/models/absences.js';
import { actionLabel } from '../src/models/audit.js';
import request from 'supertest';
import { makeApp, createTestUser, loginAs, csrfFrom, enrollTotp } from './helpers.js';

let n = 0;
function addUser(db, { rankName = 'Cadet', active = 1 } = {}) {
  n += 1;
  const id = createUser(db, { email: `a${n}@lspd.test`, first_name: 'Agent', last_name: `Nom${n}`, badge: `B${n}`,
    rank_id: findRankByName(db, rankName).id, staff_role: null, password_hash: 'x', must_change_password: false });
  if (!active) db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(id);
  return id;
}

test('todayParis et daysBetween', () => {
  assert.equal(todayParis(new Date('2026-12-31T23:30:00Z')), '2027-01-01');
  assert.equal(todayParis(new Date('2026-06-15T10:00:00Z')), '2026-06-15');
  assert.equal(daysBetween('2026-12-30', '2027-01-02'), 4);
  assert.equal(daysBetween('2026-12-30', '2026-12-30'), 1);
});

test('parseMonth', () => {
  const today = '2026-12-22';
  assert.deepEqual(parseMonth('2027-02', today), { year: 2027, month: 2 });
  for (const bad of ['2026-13', '2026-00', 'abc', '9999-01', '1999-12', undefined, ['2027-01']]) {
    assert.deepEqual(parseMonth(bad, today), { year: 2026, month: 12 });
  }
});

test('migration : base neuve, aucun grade n\'a absences.manage', () => {
  const db = openDb(':memory:');
  assert.ok(SCHEMA_VERSION >= 3);
  assert.equal(db.pragma('user_version', { simple: true }), SCHEMA_VERSION);
  for (const r of db.prepare('SELECT permissions FROM ranks').all()) {
    assert.ok(!JSON.parse(r.permissions).includes('absences.manage'));
  }
  db.close();
});

test('libellés d\'audit', () => {
  assert.equal(actionLabel('absence.approve'), 'Validation d\'absence');
  assert.equal(actionLabel('absence.refuse'), 'Refus d\'absence');
  assert.equal(actionLabel('absence.update'), 'Modification d\'absence');
  assert.equal(actionLabel('absence.delete'), 'Suppression d\'absence');
});

test('hasOverlap : pending/approved seulement, exceptId ignoré', () => {
  const db = openDb(':memory:');
  const u = addUser(db);
  const pending = createAbsence(db, { userId: u, start: '2027-01-10', end: '2027-01-12', reason: 'a', status: 'pending' });
  assert.equal(hasOverlap(db, u, '2027-01-12', '2027-01-20'), true);
  assert.equal(hasOverlap(db, u, '2027-01-01', '2027-01-10'), true);
  assert.equal(hasOverlap(db, u, '2027-01-13', '2027-01-20'), false);
  assert.equal(hasOverlap(db, u, '2027-01-10', '2027-01-12', pending), false);
  assert.equal(hasOverlap(db, addUser(db), '2027-01-10', '2027-01-12'), false);
  decideAbsence(db, pending, 'approved', u);
  assert.equal(hasOverlap(db, u, '2027-01-11', '2027-01-11'), true);
  decideAbsence(db, pending, 'refused', u);
  assert.equal(hasOverlap(db, u, '2027-01-11', '2027-01-11'), false);
  db.close();
});

test('CRUD, listOwnAbsences et décision', () => {
  const db = openDb(':memory:');
  const u = addUser(db);
  const a = createAbsence(db, { userId: u, start: '2027-01-01', end: '2027-01-02', reason: 'x', status: 'pending' });
  const b = createAbsence(db, { userId: u, start: '2027-03-01', end: '2027-03-02', reason: 'y', status: 'approved' });
  assert.equal(findAbsence(db, a).user_id, u);
  assert.equal(findAbsence(db, 9999), undefined);
  assert.deepEqual(listOwnAbsences(db, u).map((r) => r.id), [b, a]);
  decideAbsence(db, a, 'approved', u);
  const row = findAbsence(db, a);
  assert.equal(row.status, 'approved');
  assert.equal(row.decided_by, u);
  assert.ok(row.decided_at);
  updateAbsence(db, a, { start: '2027-01-05', end: '2027-01-06', reason: 'z' });
  assert.deepEqual([findAbsence(db, a).start_date, findAbsence(db, a).end_date, findAbsence(db, a).reason],
    ['2027-01-05', '2027-01-06', 'z']);
  deleteAbsence(db, a);
  assert.equal(findAbsence(db, a), undefined);
  assert.throws(() => createAbsence(db, { userId: u, start: '2027-01-05', end: '2027-01-01', reason: 'x', status: 'pending' }));
  db.close();
});

test('listApprovedInRange : approuvées, agents actifs, chevauchement, tri', () => {
  const db = openDb(':memory:');
  const low = addUser(db, { rankName: 'Cadet' });
  const high = addUser(db, { rankName: 'Captain' });
  const gone = addUser(db, { active: 0 });
  const mk = (userId, start, end, status) => createAbsence(db, { userId, start, end, reason: 'r', status });
  mk(low, '2027-01-10', '2027-01-12', 'approved');
  mk(high, '2026-12-30', '2027-01-02', 'approved');
  mk(low, '2027-01-15', '2027-01-16', 'pending');
  mk(low, '2027-01-17', '2027-01-18', 'refused');
  mk(gone, '2027-01-10', '2027-01-12', 'approved');
  mk(low, '2027-02-10', '2027-02-12', 'approved');
  const rows = listApprovedInRange(db, '2027-01-01', '2027-01-31');
  assert.deepEqual(rows.map((r) => r.user_id), [high, low]);
  assert.equal(rows[0].rank_name, 'Captain');
  assert.ok(rows[0].rank_position > rows[1].rank_position);
  assert.ok('first_name' in rows[0] && 'last_name' in rows[0] && 'badge' in rows[0]);
  assert.ok(rows.every((r) => !('reason' in r)));
  db.close();
});

test('listForManagers : pending toujours, le reste tant que non terminé', () => {
  const db = openDb(':memory:');
  const u = addUser(db);
  const mk = (start, end, status) => createAbsence(db, { userId: u, start, end, reason: 'r', status });
  const oldPending = mk('2026-01-01', '2026-01-02', 'pending');
  const oldApproved = mk('2026-01-01', '2026-01-02', 'approved');
  const current = mk('2026-12-20', '2026-12-22', 'approved');
  const future = mk('2027-01-01', '2027-01-02', 'refused');
  const ids = listForManagers(db, '2026-12-22').map((r) => r.id);
  assert.ok(ids.includes(oldPending) && ids.includes(current) && ids.includes(future));
  assert.ok(!ids.includes(oldApproved));
  const gone = addUser(db, { active: 0 });
  const ghost = createAbsence(db, { userId: gone, start: '2027-01-01', end: '2027-01-02', reason: 'r', status: 'pending' });
  assert.ok(!listForManagers(db, '2026-12-22').some((r) => r.id === ghost));
  const row = listForManagers(db, '2026-12-22')[0];
  assert.ok('staff_role' in row && 'rank_position' in row && 'user_id' in row);
  db.close();
});

// ---- Côté agent ----
const TODAY = todayParis();
const day = (n) => addDays(TODAY, n);
const rowsOf = (db) => db.prepare('SELECT * FROM absences ORDER BY id').all();

async function setup(opts) {
  const { app, db } = makeApp();
  const user = await createTestUser(db, opts);
  const agent = await loginAs(app, user);
  return { app, db, user, agent };
}

// Gestionnaire des absences (grade avec absences.manage seule).
async function plannerOf(app, db) {
  db.prepare('UPDATE ranks SET permissions = ? WHERE name = ?').run(JSON.stringify(['absences.manage']), 'Lieutenant');
  return loginAs(app, await createTestUser(db, { rankName: 'Lieutenant' }));
}

async function declare(agent, fields, path = '/agent/absences') {
  const page = await agent.get('/agent/absences');
  return agent.post(path).type('form').send({ _csrf: csrfFrom(page), ...fields });
}

test('anonyme : redirigé vers /connexion', async () => {
  const { app } = makeApp();
  for (const res of [await request(app).get('/agent/absences'), await request(app).get('/commandement/absences/planning'),
    await request(app).post('/agent/absences'),
    await request(app).post('/agent/absences/1/annuler')]) {
    assert.equal(res.status, 302);
    assert.match(res.headers.location, /^\/connexion/);
  }
});

test('déclaration valide : en attente, invisible au planning des autres, visible dans « Mes absences »', async () => {
  const { app, db, user, agent } = await setup();
  const res = await declare(agent, { start_date: day(1), end_date: day(3), reason: '  Vacances   en famille ' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/agent/absences');
  const [row] = rowsOf(db);
  assert.equal(row.status, 'pending');
  assert.equal(row.user_id, user.id);
  assert.equal(row.reason, 'Vacances en famille');
  const mine = await agent.get('/agent/absences');
  assert.match(mine.text, /Vacances en famille/);
  assert.match(mine.text, /En attente/);
  assert.match(mine.text, /Annuler/);
  const planner = await plannerOf(app, db);
  const page = await planner.get(`/commandement/absences/planning?mois=${day(1).slice(0, 7)}`);
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.text, /Vacances en famille/);
  assert.doesNotMatch(page.text, new RegExp(user.email));
  assert.match(page.text, /Aucune absence validée ce mois-ci/);
});

test('absence validée : visible au planning d\'un gestionnaire, sans le motif', async () => {
  const { app, db, user } = await setup();
  createAbsence(db, { userId: user.id, start: TODAY, end: day(2), reason: 'Motif très secret', status: 'approved' });
  const res = await (await plannerOf(app, db)).get('/commandement/absences/planning');
  assert.equal(res.status, 200);
  assert.match(res.text, /class="planning"/);
  assert.match(res.text, /Test\d+/);
  assert.match(res.text, /Absent du/);
  assert.match(res.text, /Absents aujourd/);
  assert.doesNotMatch(res.text, /Motif très secret/);
});

test('planning réservé aux gestionnaires : 403 et pas d\'onglet pour un agent', async () => {
  const { app, db, user, agent } = await setup({ rankName: 'Sergeant II' });
  createAbsence(db, { userId: user.id, start: TODAY, end: day(2), reason: 'Motif perso', status: 'approved' });
  const own = await agent.get('/agent/absences');
  assert.equal(own.status, 200);
  assert.match(own.text, /Déclarer une absence/);
  assert.doesNotMatch(own.text, /class="tabs"|absences\/planning|class="planning"|Absents aujourd/);
  const denied = await agent.get('/commandement/absences/planning');
  assert.equal(denied.status, 403);
  assert.doesNotMatch(denied.text, /Test\d+<span|Absents aujourd/);
  const planner = await plannerOf(app, db);
  // L'espace agent ne montre que ses propres demandes ; le planning et la validation sont au Commandement.
  assert.doesNotMatch((await planner.get('/agent/absences')).text, /class="tabs"|absences\/planning/);
  const requests = await planner.get('/commandement/absences');
  assert.match(requests.text, /href="\/commandement\/absences" aria-current="page">Demandes</);
  assert.match(requests.text, /href="\/commandement\/absences\/planning">Planning</);
  const planning = await planner.get('/commandement/absences/planning');
  assert.equal(planning.status, 200);
  assert.match(planning.text, /href="\/commandement\/absences\/planning" aria-current="page">Planning</);
  assert.match(planning.text, /class="planning"/);
  assert.doesNotMatch(planning.text, /Déclarer une absence|Motif perso/);
  const founder = await loginAs(app, await createTestUser(db, { staff_role: 'founder' }));
  assert.equal((await founder.get('/commandement/absences/planning')).status, 200);
});

test('déclaration invalide : 400 et rien en base', async () => {
  const { db, agent } = await setup();
  const long = 'x'.repeat(201);
  const cases = [
    { start_date: day(-1), end_date: day(2), reason: 'Début passé' },
    { start_date: day(5), end_date: day(4), reason: 'Fin avant début' },
    { start_date: day(1), end_date: day(91), reason: '91 jours' },
    { start_date: day(1), end_date: day(2), reason: '   ' },
    { start_date: day(1), end_date: day(2), reason: long },
    { start_date: '2026-02-30', end_date: '2026-03-02', reason: 'Date impossible' },
    { start_date: '2027-13-01', end_date: '2027-13-02', reason: 'Mois impossible' },
    { start_date: 'demain', end_date: day(2), reason: 'Format' },
    { start_date: day(366), end_date: day(367), reason: 'Trop loin' },
  ];
  for (const fields of cases) {
    const res = await declare(agent, fields);
    assert.equal(res.status, 400, JSON.stringify(fields).slice(0, 60));
    assert.match(res.text, /form-error/);
  }
  assert.equal(rowsOf(db).length, 0);
  const ok = await declare(agent, { start_date: day(1), end_date: day(90), reason: '90 jours pile' });
  assert.equal(ok.status, 302);
  const far = await declare(agent, { start_date: day(366), end_date: day(367), reason: 'Trop loin' });
  assert.match(far.text, /dans les 12 prochains mois/);
  const edge = await declare(agent, { start_date: day(365), end_date: day(365), reason: 'Limite' });
  assert.equal(edge.status, 302);
});

test('déclaration : chevauchement refusé, saisie conservée', async () => {
  const { db, agent } = await setup();
  await declare(agent, { start_date: day(2), end_date: day(5), reason: 'Première' });
  const res = await declare(agent, { start_date: day(5), end_date: day(8), reason: 'Seconde' });
  assert.equal(res.status, 400);
  assert.match(res.text, /Vous avez déjà une absence sur ces dates\./);
  assert.match(res.text, /value="Seconde"/);
  assert.equal(rowsOf(db).length, 1);
});

test('fondateur : validée directement', async () => {
  const { db, agent } = await setup({ staff_role: 'founder' });
  await declare(agent, { start_date: day(1), end_date: day(2), reason: 'Fondateur' });
  assert.equal(rowsOf(db)[0].status, 'approved');
});

test('annuler : la sienne en attente est supprimée, les autres cas donnent 404', async () => {
  const { db, user, agent } = await setup();
  const mine = createAbsence(db, { userId: user.id, start: day(1), end: day(2), reason: 'r', status: 'pending' });
  const approved = createAbsence(db, { userId: user.id, start: day(10), end: day(11), reason: 'r', status: 'approved' });
  const strangerId = (await createTestUser(db)).id;
  const theirs = createAbsence(db, { userId: strangerId, start: day(1), end: day(2), reason: 'r', status: 'pending' });
  for (const id of [approved, theirs, 99999]) {
    assert.equal((await declare(agent, {}, `/agent/absences/${id}/annuler`)).status, 404);
  }
  assert.equal((await declare(agent, {}, '/agent/absences/abc/annuler')).status, 404);
  assert.equal(rowsOf(db).length, 3);
  const res = await declare(agent, {}, `/agent/absences/${mine}/annuler`);
  assert.equal(res.status, 302);
  assert.equal(findAbsence(db, mine), undefined);
  assert.equal(rowsOf(db).length, 2);
});

test('annuler : un fondateur annule sa propre absence validée, un agent non', async () => {
  const founder = await setup({ staff_role: 'founder' });
  const made = await declare(founder.agent, { start_date: day(1), end_date: day(2), reason: 'Erreur' });
  assert.equal(made.status, 302);
  const [row] = rowsOf(founder.db);
  assert.equal(row.status, 'approved');
  assert.match((await founder.agent.get('/agent/absences')).text, /Annuler/);
  assert.equal((await declare(founder.agent, {}, `/agent/absences/${row.id}/annuler`)).status, 302);
  assert.equal(findAbsence(founder.db, row.id), undefined);
  const { db, user, agent } = await setup();
  const own = createAbsence(db, { userId: user.id, start: day(1), end: day(2), reason: 'r', status: 'approved' });
  assert.doesNotMatch((await agent.get('/agent/absences')).text, /Annuler/);
  assert.equal((await declare(agent, {}, `/agent/absences/${own}/annuler`)).status, 404);
  assert.ok(findAbsence(db, own));
});

test('POST sans jeton CSRF : refusé', async () => {
  const { db, agent } = await setup();
  const res = await agent.post('/agent/absences').type('form').send({ start_date: day(1), end_date: day(2), reason: 'x' });
  assert.equal(res.status, 403);
  assert.equal(rowsOf(db).length, 0);
});

test('?mois invalide : 200 sur le mois courant ; liens de navigation', async () => {
  const { app, db } = await setup();
  const res = await (await plannerOf(app, db)).get('/commandement/absences/planning?mois=abc');
  assert.equal(res.status, 200);
  const [year, month] = TODAY.split('-').map(Number);
  assert.match(res.text, new RegExp(`/commandement/absences/planning\\?mois=${monthKey({ year, month }, -1)}`));
  assert.match(res.text, new RegExp(`mois=${monthKey({ year, month }, 1)}`));
  assert.match(res.text, new RegExp(`Planning de ${monthLabel({ year, month })}`));
  assert.match(res.text, /Mois précédent/);
  assert.match(res.text, /Mois suivant/);
});

test('planningRows : barre à cheval sur deux mois, chaque ligne couvre tout le mois', () => {
  const rows = [{ user_id: 1, first_name: 'A', last_name: 'B', rank_name: 'Cadet', start_date: '2027-01-28', end_date: '2027-02-03' }];
  const jan = planningRows(rows, 2027, 1, '2027-01-29');
  const feb = planningRows(rows, 2027, 2);
  const span = (cells) => cells.reduce((n, c) => n + (c.bar ? c.span : 1), 0);
  assert.equal(jan.days.length, 31);
  assert.equal(feb.days.length, 28);
  assert.equal(span(jan.agents[0].cells), 31);
  assert.equal(span(feb.agents[0].cells), 28);
  assert.equal(jan.agents[0].cells.at(-1).span, 4);
  assert.equal(feb.agents[0].cells[0].span, 3);
  assert.equal(jan.agents[0].cells.at(-1).label, 'Absent du 28/01/2027 au 03/02/2027');
  assert.ok(jan.days[28].today && !jan.days[27].today);
  assert.ok(jan.days[1].weekend && jan.days[2].weekend && !jan.days[3].weekend); // 2 et 3 janvier 2027 : samedi, dimanche
});

test('planningRows : deux absences du même agent, une seule ligne', () => {
  const base = { user_id: 1, first_name: 'A', last_name: 'B', rank_name: 'Cadet' };
  const { agents } = planningRows([{ ...base, start_date: '2027-03-02', end_date: '2027-03-03' },
    { ...base, start_date: '2027-03-10', end_date: '2027-03-31' }], 2027, 3);
  assert.equal(agents.length, 1);
  assert.equal(agents[0].cells.reduce((n, c) => n + (c.bar ? c.span : 1), 0), 31);
  assert.equal(agents[0].cells.filter((c) => c.bar).length, 2);
});

test('validateAbsence : allowPastStart et exceptId', () => {
  const db = openDb(':memory:');
  const u = addUser(db);
  const id = createAbsence(db, { userId: u, start: '2027-05-10', end: '2027-05-12', reason: 'r', status: 'pending' });
  const body = { start_date: '2027-05-10', end_date: '2027-05-11', reason: 'Modifiée' };
  assert.ok(validateAbsence(db, { body, userId: u, today: '2027-05-11' }).errors.start_date);
  assert.ok(validateAbsence(db, { body, userId: u, today: '2027-05-01' }).errors.end_date);
  assert.ok(validateAbsence(db, { body, userId: u, today: '2027-05-11', exceptId: id, allowPastStart: true }).data);
  assert.ok(validateAbsence(db, { body: undefined, userId: u, today: '2027-05-01' }).errors.reason);
  db.close();
});

// ---- Côté gestionnaire ----
const audits = (db) => db.prepare("SELECT * FROM audit_log WHERE action LIKE 'absence.%' ORDER BY id").all();

// Captain avec absences.manage (aucun grade ne l'a par défaut).
async function managerSetup({ perms = ['absences.manage'] } = {}) {
  const { app, db, config } = makeApp();
  db.prepare('UPDATE ranks SET permissions = ? WHERE name = ?').run(JSON.stringify(perms), 'Captain');
  const manager = await createTestUser(db, { rankName: 'Captain' });
  const agent = await loginAs(app, manager);
  enrollTotp(db, config, manager.id);
  return { app, db, manager, agent };
}

async function managerPost(agent, path, fields = {}, from = '/commandement/absences') {
  const page = await agent.get(from);
  return agent.post(path).type('form').send({ _csrf: csrfFrom(page), ...fields });
}

async function ownedBy(db, rankName, status = 'pending', start = day(2), end = day(4)) {
  const owner = await createTestUser(db, { rankName });
  const id = createAbsence(db, { userId: owner.id, start, end, reason: 'Motif privé', status });
  return { owner, id, badge: db.prepare('SELECT badge FROM users WHERE id = ?').pluck().get(owner.id) };
}

test('gestion : sans absences.manage → 403 (GET et POST), rien ne change', async () => {
  const { db, agent } = await managerSetup({ perms: ['audit.view'] });
  const { id } = await ownedBy(db, 'Officer I');
  for (const path of ['/commandement/absences', `/commandement/absences/${id}/modifier`]) assert.equal((await agent.get(path)).status, 403);
  const page = await agent.get('/commandement');
  for (const path of ['valider', 'refuser', 'supprimer', 'modifier']) {
    const res = await agent.post(`/commandement/absences/${id}/${path}`).type('form').send({ _csrf: csrfFrom(page) });
    assert.equal(res.status, 403, path);
  }
  assert.equal(findAbsence(db, id).status, 'pending');
  assert.equal(audits(db).length, 0);
});

test('gestion : liste filtrée par autorité, motif visible, échappement', async () => {
  const { db, agent, manager } = await managerSetup();
  const mine = await ownedBy(db, 'Officer I');
  db.prepare('UPDATE absences SET reason = ? WHERE id = ?').run('<b>gras</b>', mine.id);
  const above = await ownedBy(db, 'Commander');
  createAbsence(db, { userId: manager.id, start: day(1), end: day(2), reason: 'Ma propre absence', status: 'pending' });
  const res = await agent.get('/commandement/absences');
  assert.equal(res.status, 200);
  assert.match(res.text, /&lt;b&gt;gras&lt;\/b&gt;/);
  assert.doesNotMatch(res.text, /<b>gras/);
  assert.match(res.text, new RegExp(`/commandement/absences/${mine.id}/valider`));
  assert.doesNotMatch(res.text, new RegExp(`/commandement/absences/${above.id}/`));
  assert.doesNotMatch(res.text, /Ma propre absence/);
});

test('gestion : valider une demande → approved, decided_by, audit, flash', async () => {
  const { db, agent, manager } = await managerSetup();
  const { id, badge } = await ownedBy(db, 'Officer I');
  const res = await managerPost(agent, `/commandement/absences/${id}/valider`);
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/commandement/absences');
  const row = findAbsence(db, id);
  assert.equal(row.status, 'approved');
  assert.equal(row.decided_by, manager.id);
  const [log] = audits(db);
  assert.equal(log.action, 'absence.approve');
  assert.equal(log.target, `absence:${id}`);
  assert.equal(log.actor_id, manager.id);
  assert.equal(log.details, `${badge} : ${formatDay(day(2))} → ${formatDay(day(4))}`);
  assert.match((await agent.get('/commandement/absences')).text, /Absence validée/);
  // déjà décidée : 404, aucun nouvel audit
  assert.equal((await managerPost(agent, `/commandement/absences/${id}/refuser`)).status, 404);
  assert.equal(findAbsence(db, id).status, 'approved');
  assert.equal(audits(db).length, 1);
});

test('gestion : refuser une demande', async () => {
  const { db, agent, manager } = await managerSetup();
  const { id } = await ownedBy(db, 'Cadet');
  assert.equal((await managerPost(agent, `/commandement/absences/${id}/refuser`)).status, 302);
  assert.equal(findAbsence(db, id).status, 'refused');
  assert.equal(findAbsence(db, id).decided_by, manager.id);
  assert.equal(audits(db)[0].action, 'absence.refuse');
});

test('gestion : hors autorité, soi-même, inconnu, invalide → même 404, aucun effet', async () => {
  const { db, agent, manager } = await managerSetup();
  const above = await ownedBy(db, 'Commander');
  const peer = await ownedBy(db, 'Captain');
  const own = createAbsence(db, { userId: manager.id, start: day(1), end: day(2), reason: 'r', status: 'pending' });
  const before = JSON.stringify(rowsOf(db));
  let reference;
  for (const id of [above.id, peer.id, own, 99999, 'abc', '0']) {
    for (const action of ['valider', 'refuser', 'supprimer']) {
      const res = await managerPost(agent, `/commandement/absences/${id}/${action}`);
      assert.equal(res.status, 404, `${id} ${action}`);
      reference ??= res.text;
      assert.equal(res.text, reference);
    }
    const get = await agent.get(`/commandement/absences/${id}/modifier`);
    assert.equal(get.status, 404, `GET ${id}`);
    const post = await managerPost(agent, `/commandement/absences/${id}/modifier`, { start_date: day(1), end_date: day(2), reason: 'x' });
    assert.equal(post.status, 404, `POST ${id}`);
  }
  assert.equal(JSON.stringify(rowsOf(db)), before);
  assert.equal(audits(db).length, 0);
});

test('gestion : modifier accepte un début passé, exclut l\'absence elle-même du chevauchement, audit', async () => {
  const { db, agent } = await managerSetup();
  const { id, owner, badge } = await ownedBy(db, 'Officer I', 'approved', day(-5), day(2));
  const form = await agent.get(`/commandement/absences/${id}/modifier`);
  assert.equal(form.status, 200);
  assert.match(form.text, new RegExp(`value="${day(-5)}"`));
  assert.match(form.text, /Motif privé/);
  const res = await managerPost(agent, `/commandement/absences/${id}/modifier`,
    { start_date: day(-4), end_date: day(3), reason: '  Nouveau   motif ' }, `/commandement/absences/${id}/modifier`);
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/commandement/absences');
  const row = findAbsence(db, id);
  assert.deepEqual([row.start_date, row.end_date, row.reason, row.status], [day(-4), day(3), 'Nouveau motif', 'approved']);
  const [log] = audits(db);
  assert.equal(log.action, 'absence.update');
  assert.equal(log.details, `${badge} : ${formatDay(day(-4))} → ${formatDay(day(3))}`);
  // chevauchement avec une autre absence du même agent : 400
  createAbsence(db, { userId: owner.id, start: day(10), end: day(12), reason: 'autre', status: 'pending' });
  const bad = await managerPost(agent, `/commandement/absences/${id}/modifier`,
    { start_date: day(-4), end_date: day(11), reason: 'x' }, `/commandement/absences/${id}/modifier`);
  assert.equal(bad.status, 400);
  assert.match(bad.text, /Une autre absence de cet agent couvre déjà ces dates\./);
  assert.doesNotMatch(bad.text, /Vous avez déjà/);
  assert.equal(findAbsence(db, id).end_date, day(3));
  assert.equal(audits(db).length, 1);
  // fin avant début : 400
  const inv = await managerPost(agent, `/commandement/absences/${id}/modifier`,
    { start_date: day(5), end_date: day(4), reason: 'x' }, `/commandement/absences/${id}/modifier`);
  assert.equal(inv.status, 400);
  // début à plus de 12 mois : 400 aussi côté gestion
  const far = await managerPost(agent, `/commandement/absences/${id}/modifier`,
    { start_date: day(366), end_date: day(367), reason: 'x' }, `/commandement/absences/${id}/modifier`);
  assert.equal(far.status, 400);
  assert.match(far.text, /12 prochains mois/);
});

test('gestion : supprimer', async () => {
  const { db, agent } = await managerSetup();
  const { id, badge } = await ownedBy(db, 'Officer I', 'approved');
  const res = await managerPost(agent, `/commandement/absences/${id}/supprimer`);
  assert.equal(res.status, 302);
  assert.equal(findAbsence(db, id), undefined);
  const [log] = audits(db);
  assert.equal(log.action, 'absence.delete');
  assert.equal(log.details, `${badge} : ${formatDay(day(2))} → ${formatDay(day(4))}`);
});

test('gestion : POST sans jeton CSRF refusé', async () => {
  const { db, agent } = await managerSetup();
  const { id } = await ownedBy(db, 'Officer I');
  const res = await agent.post(`/commandement/absences/${id}/valider`).type('form').send({});
  assert.equal(res.status, 403);
  assert.equal(findAbsence(db, id).status, 'pending');
});

test('tableau de bord : section et nombre de demandes en attente seulement avec la permission', async () => {
  const { db, agent, manager } = await managerSetup();
  await ownedBy(db, 'Officer I');
  await ownedBy(db, 'Cadet');
  await ownedBy(db, 'Commander'); // hors autorité : non compté
  createAbsence(db, { userId: manager.id, start: day(1), end: day(2), reason: 'r', status: 'pending' }); // la sienne : non comptée
  const res = await agent.get('/commandement');
  assert.match(res.text, /href="\/commandement\/absences"/);
  assert.match(res.text, /2 demandes en attente\./);
  const none = await managerSetup({ perms: ['audit.view'] });
  const page = await none.agent.get('/commandement');
  assert.doesNotMatch(page.text, /href="\/commandement\/absences"/);
  const empty = await managerSetup();
  assert.match((await empty.agent.get('/commandement')).text, /Aucune demande en attente\./);
});
