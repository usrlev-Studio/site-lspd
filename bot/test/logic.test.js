import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
import { parseDefcon, fetchDefcon, defconEmbed, presenceText } from '../src/defcon.js';
import { parsePatchnotes, loadPatchnotes, planNotes, noteEmbed } from '../src/patchnotes.js';
import { loadState, saveState } from '../src/state.js';

const ENV = { DISCORD_TOKEN: 'jeton', DEFCON_CHANNEL_ID: '123456789012345678', PATCHNOTES_CHANNEL_ID: '223456789012345678' };
const DEFCON = { level: 2, label: 'Alerte élevée', message: 'Gilet obligatoire', updatedAt: Date.UTC(2026, 11, 23, 14, 5) };
const note = (id, title = `Note ${id}`) => ({ id, date: id.slice(0, 10), title, items: ['Un changement'] });

test('config : valeurs par défaut, erreurs regroupées sans afficher le jeton', () => {
  const c = loadConfig(ENV);
  assert.equal(c.siteUrl, 'http://lspd:3000');
  assert.equal(c.pollMs, 5_000);
  assert.equal(c.stateFile, 'data/state.json');
  assert.equal(loadConfig({ ...ENV, POLL_SECONDS: '1' }).pollMs, 5_000);
  assert.equal(loadConfig({ ...ENV, POLL_SECONDS: '30' }).pollMs, 30_000);
  assert.equal(loadConfig({ ...ENV, POLL_SECONDS: 'abc' }).pollMs, 5_000);
  assert.equal(loadConfig({ ...ENV, POLL_SECONDS: '99999' }).pollMs, 3_600_000);
  assert.throws(() => loadConfig({}), /DISCORD_TOKEN.*DEFCON_CHANNEL_ID.*PATCHNOTES_CHANNEL_ID/);
  assert.throws(() => loadConfig({ ...ENV, DEFCON_CHANNEL_ID: '#defcon' }), /DEFCON_CHANNEL_ID/);
  assert.throws(() => loadConfig({ ...ENV, SITE_URL: 'file:///etc/passwd' }), /SITE_URL/);
  try {
    loadConfig({ ...ENV, DISCORD_TOKEN: 'secret-a-ne-pas-afficher', DEFCON_CHANNEL_ID: 'x' });
  } catch (err) {
    assert.doesNotMatch(err.message, /secret-a-ne-pas-afficher/);
  }
});

test('DEFCON : réponse du site validée', () => {
  assert.deepEqual(parseDefcon({ ...DEFCON, extra: 1 }), DEFCON);
  assert.deepEqual(parseDefcon({ ...DEFCON, updatedAt: null }).updatedAt, null);
  for (const bad of [null, [], { ...DEFCON, level: 6 }, { ...DEFCON, level: '2' }, { ...DEFCON, label: 3 },
    { ...DEFCON, message: 'x'.repeat(1001) }, { ...DEFCON, updatedAt: 'hier' }]) {
    assert.throws(() => parseDefcon(bad), /réponse DEFCON invalide/);
  }
});

test('DEFCON : lecture du site, erreur HTTP remontée', async () => {
  let called;
  const ok = async (url, opts) => { called = { url: String(url), opts }; return { ok: true, json: async () => DEFCON }; };
  assert.deepEqual(await fetchDefcon('http://lspd:3000', { fetchImpl: ok }), DEFCON);
  assert.equal(called.url, 'http://lspd:3000/api/defcon');
  assert.ok(called.opts.signal instanceof AbortSignal);
  await assert.rejects(fetchDefcon('http://lspd:3000', { fetchImpl: async () => ({ ok: false, status: 502 }) }), /HTTP 502/);
});

test('DEFCON : encart coloré selon le niveau et statut', () => {
  const e = defconEmbed(DEFCON);
  assert.equal(e.title, 'DEFCON 2 · Alerte élevée');
  assert.equal(e.description, 'Gilet obligatoire');
  assert.equal(e.color, 0xff8a2a);
  assert.equal(e.timestamp, '2026-12-23T14:05:00.000Z');
  assert.equal(defconEmbed({ ...DEFCON, level: 5, message: '' }).color, 0x3ccf7f);
  assert.equal(defconEmbed({ ...DEFCON, message: '' }).description, 'Aucune consigne particulière.');
  assert.equal(defconEmbed({ ...DEFCON, updatedAt: null }).timestamp, undefined);
  assert.equal(presenceText(DEFCON), 'DEFCON 2 · Alerte élevée');
});

test('notes : fichier validé (identifiants uniques, champs requis, tailles)', () => {
  assert.deepEqual(parsePatchnotes([note('2026-12-23')]), [note('2026-12-23')]);
  for (const bad of [{}, [note('2026-12-23'), note('2026-12-23')], [{ ...note('2026-12-23'), items: [] }],
    [{ ...note('2026-12-23'), title: '' }], [{ ...note('2026-12-23'), id: '../x' }],
    [{ ...note('2026-12-23'), items: ['x'.repeat(301)] }], [{ ...note('2026-12-23'), date: '23/12/2026' }]]) {
    assert.throws(() => parsePatchnotes(bad), /notes de mise à jour invalides/);
  }
});

test('notes : le fichier du dépôt est valide', () => {
  const notes = loadPatchnotes(new URL('../patchnotes.json', import.meta.url));
  assert.ok(notes.length >= 1);
});

test('notes : premier démarrage → seule la plus récente ; ensuite les nouvelles dans l\'ordre', () => {
  const notes = [note('2026-12-20'), note('2026-12-22'), note('2026-12-23')];
  assert.deepEqual(planNotes(notes, undefined), { publish: [notes[2]], posted: ['2026-12-20', '2026-12-22'] });
  assert.deepEqual(planNotes(notes, ['2026-12-20']), { publish: [notes[1], notes[2]], posted: ['2026-12-20'] });
  assert.deepEqual(planNotes(notes, notes.map((n) => n.id)).publish, []);
  assert.deepEqual(planNotes([], undefined), { publish: [], posted: [] });
});

test('notes : encart en liste à puces, date en français', () => {
  const e = noteEmbed({ id: '2026-12-23', date: '2026-12-23', title: 'Bot Discord', items: ['A', 'B'] });
  assert.equal(e.title, 'Bot Discord');
  assert.equal(e.description, '• A\n• B');
  assert.equal(e.footer.text, 'Mise à jour du 23/12/2026');
});

test('état : absent ou illisible → vide ; écriture puis relecture', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lspd-bot-'));
  const file = join(dir, 'sous', 'state.json');
  assert.deepEqual(loadState(file), {});
  saveState(file, { defconMessageId: '123456789012345678', postedNotes: ['a'] });
  assert.deepEqual(loadState(file), { defconMessageId: '123456789012345678', postedNotes: ['a'] });
  assert.match(readFileSync(file, 'utf8'), /postedNotes/);
  writeFileSync(file, '{abîmé');
  assert.deepEqual(loadState(file), {});
  writeFileSync(file, '[1,2]');
  assert.deepEqual(loadState(file), {});
  writeFileSync(file, 'null');
  assert.deepEqual(loadState(file), {});
  // Champs mal formés ignorés un par un.
  writeFileSync(file, JSON.stringify({ defconMessageId: 42, postedNotes: 'a,b' }));
  assert.deepEqual(loadState(file), {});
  writeFileSync(file, JSON.stringify({ defconMessageId: '../x', postedNotes: ['a', 3] }));
  assert.deepEqual(loadState(file), {});
  writeFileSync(file, JSON.stringify({ defconMessageId: '1', postedNotes: [], autre: 'x' }));
  assert.deepEqual(loadState(file), { defconMessageId: '1', postedNotes: [] });
});
