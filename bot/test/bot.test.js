import test from 'node:test';
import assert from 'node:assert/strict';
import { createBot } from '../src/bot.js';

const CONFIG = { defconChannelId: 'c-defcon', patchnotesChannelId: 'c-notes' };
const DEFCON = { level: 2, label: 'Alerte élevée', message: '', updatedAt: 1 };
const NOTES = [{ id: '2026-12-22', date: '2026-12-22', title: 'Ancienne', items: ['a'] },
  { id: '2026-12-23', date: '2026-12-23', title: 'Nouvelle', items: ['b'] }];

// Faux Discord : salons avec messages, erreurs « message inconnu » (10008) comme l'API.
function fakeDiscord() {
  const sent = [];
  const edited = [];
  const messages = new Map();
  let next = 1;
  const channel = (id) => ({
    send: async (payload) => {
      const msg = { id: `m${next++}`, edit: async (p) => { edited.push({ id: msg.id, payload: p }); return msg; } };
      messages.set(msg.id, msg);
      sent.push({ channel: id, payload });
      return msg;
    },
    messages: { fetch: async (msgId) => {
      if (!messages.has(msgId)) throw Object.assign(new Error('Unknown Message'), { code: 10008 });
      return messages.get(msgId);
    } },
  });
  return { sent, edited, messages, getChannel: async (id) => channel(id) };
}

function setup({ state = {}, defcon = DEFCON, notes = NOTES } = {}) {
  const discord = fakeDiscord();
  const presences = [];
  const saves = [];
  const logs = [];
  const current = { defcon, getChannel: discord.getChannel };
  const bot = createBot({ config: CONFIG, notes, state, getChannel: (id) => current.getChannel(id),
    fetchDefcon: async () => { if (current.defcon instanceof Error) throw current.defcon; return current.defcon; },
    setPresence: (text) => presences.push(text), save: (s) => saves.push(structuredClone(s)), log: (m) => logs.push(m) });
  return { bot, discord, presences, saves, logs, state, current };
}

test('DEFCON : premier passage crée le message, ensuite il est modifié seulement si le niveau change', async () => {
  const t = setup();
  await t.bot.tick();
  assert.equal(t.discord.sent.filter((s) => s.channel === 'c-defcon').length, 1);
  assert.equal(t.state.defconMessageId, 'm2'); // m1 : la note publiée au même passage
  assert.deepEqual(t.discord.sent[1].payload.allowedMentions, { parse: [] });
  assert.equal(t.discord.sent[1].payload.embeds[0].title, 'DEFCON 2 · Alerte élevée');
  assert.equal(t.presences.at(-1), 'DEFCON 2 · Alerte élevée');

  await t.bot.tick();
  assert.equal(t.discord.edited.length, 0);
  assert.equal(t.presences.length, 1); // niveau inchangé : statut non renvoyé à Discord
  t.current.defcon = { ...DEFCON, level: 1, label: 'Alerte maximale', updatedAt: 2 };
  await t.bot.tick();
  assert.equal(t.discord.edited.length, 1);
  assert.equal(t.discord.edited[0].id, 'm2');
  assert.equal(t.discord.edited[0].payload.embeds[0].title, 'DEFCON 1 · Alerte maximale');
  assert.equal(t.presences.at(-1), 'DEFCON 1 · Alerte maximale');
  assert.equal(t.presences.length, 2);
});

test('DEFCON : message supprimé sur Discord → recréé', async () => {
  const t = setup({ state: { defconMessageId: 'disparu', postedNotes: NOTES.map((n) => n.id) } });
  await t.bot.tick();
  assert.equal(t.discord.sent.length, 1);
  assert.equal(t.state.defconMessageId, 'm1');
  assert.equal(t.saves.at(-1).defconMessageId, 'm1');
});

test('DEFCON : site injoignable → journalisé une seule fois, réessayé, retour signalé', async () => {
  const t = setup({ state: { postedNotes: NOTES.map((n) => n.id) } });
  t.current.defcon = new Error('connexion refusée');
  await t.bot.tick();
  await t.bot.tick();
  await t.bot.tick();
  assert.equal(t.discord.sent.length, 0);
  assert.deepEqual(t.logs, ['Affichage DEFCON en échec : site illisible (connexion refusée)']);
  t.current.defcon = DEFCON;
  await t.bot.tick();
  await t.bot.tick();
  assert.equal(t.discord.sent.length, 1);
  assert.deepEqual(t.logs.slice(1), ['DEFCON affiché : DEFCON 2 · Alerte élevée', 'Affichage DEFCON : rétabli']);
});

test('DEFCON : autre erreur Discord → pas de doublon, réessayé', async () => {
  const t = setup({ state: { defconMessageId: 'm9', postedNotes: NOTES.map((n) => n.id) } });
  const failing = { messages: { fetch: async () => { throw Object.assign(new Error('Missing Access'), { code: 50001 }); } },
    send: async () => assert.fail('ne doit pas recréer le message') };
  t.current.getChannel = async () => failing;
  await t.bot.tick();
  assert.match(t.logs.join('\n'), /Missing Access/);
});

test('notes : premier démarrage publie seulement la plus récente, une seule fois', async () => {
  const t = setup();
  await t.bot.tick();
  const notes = t.discord.sent.filter((s) => s.channel === 'c-notes');
  assert.equal(notes.length, 1);
  assert.equal(notes[0].payload.embeds[0].title, 'Nouvelle');
  assert.deepEqual(notes[0].payload.allowedMentions, { parse: [] });
  assert.deepEqual(t.state.postedNotes, ['2026-12-22', '2026-12-23']);
  await t.bot.tick();
  assert.equal(t.discord.sent.filter((s) => s.channel === 'c-notes').length, 1);
});

test('notes : envoi en échec → réessayé au passage suivant sans doublon', async () => {
  const t = setup({ state: { postedNotes: ['2026-12-22'] } });
  let fail = true;
  const real = t.discord.getChannel;
  t.current.getChannel = async (id) => {
    const ch = await real(id);
    if (id === 'c-notes' && fail) ch.send = async () => { throw new Error('Discord indisponible'); };
    return ch;
  };
  await t.bot.tick();
  assert.deepEqual(t.state.postedNotes, ['2026-12-22']);
  assert.match(t.logs.join('\n'), /Notes de mise à jour en échec : Discord indisponible/);
  fail = false;
  await t.bot.tick();
  await t.bot.tick();
  assert.equal(t.discord.sent.filter((s) => s.channel === 'c-notes').length, 1);
  assert.deepEqual(t.state.postedNotes, ['2026-12-22', '2026-12-23']);
});
