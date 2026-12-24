import { defconEmbed, presenceText } from './defcon.js';
import { noteEmbed, planNotes } from './patchnotes.js';

const UNKNOWN_MESSAGE = 10008; // code de l'API Discord : message supprimé
const NO_MENTIONS = { parse: [] }; // aucun texte du site ne peut notifier @everyone ou un rôle

// Logique du bot, sans dépendre de discord.js : Discord, le site et le disque sont fournis par l'appelant.
export function createBot({ config, notes, state, getChannel, fetchDefcon, setPresence, save, log }) {
  let lastDefcon = null;
  let timer = null;

  async function publishNotes() {
    const { publish, posted } = planNotes(notes, state.postedNotes);
    if (!state.postedNotes) {
      state.postedNotes = posted;
      save(state);
    }
    if (!publish.length) return;
    const channel = await getChannel(config.patchnotesChannelId);
    for (const note of publish) {
      await channel.send({ embeds: [noteEmbed(note)], allowedMentions: NO_MENTIONS });
      state.postedNotes.push(note.id);
      save(state);
      log(`Note de mise à jour publiée : ${note.id}`);
    }
  }

  // Un seul message DEFCON, modifié à chaque changement ; recréé s'il a été supprimé.
  async function syncDefcon() {
    const defcon = await fetchDefcon().catch((err) => {
      throw new Error(`site illisible (${err.message})`);
    });
    const key = JSON.stringify(defcon);
    if (key === lastDefcon) return; // rien n'a changé : aucun appel à Discord
    setPresence(presenceText(defcon));
    const channel = await getChannel(config.defconChannelId);
    const payload = { embeds: [defconEmbed(defcon)], allowedMentions: NO_MENTIONS };
    const existing = state.defconMessageId
      ? await channel.messages.fetch(state.defconMessageId).catch((err) => {
        if (err.code === UNKNOWN_MESSAGE) return null;
        throw err;
      })
      : null;
    if (existing) {
      await existing.edit(payload);
    } else {
      const msg = await channel.send(payload);
      state.defconMessageId = msg.id;
      save(state);
    }
    lastDefcon = key;
    log(`DEFCON affiché : ${presenceText(defcon)}`);
  }

  // Chaque partie échoue seule et sera retentée au passage suivant. Une panne qui dure n'est journalisée
  // qu'une fois (pas une ligne toutes les quelques secondes), puis son retour à la normale.
  const failures = new Map();
  async function step(name, fn) {
    try {
      await fn();
      if (failures.delete(name)) log(`${name} : rétabli`);
    } catch (err) {
      if (failures.get(name) === err.message) return;
      failures.set(name, err.message);
      log(`${name} en échec : ${err.message}`);
    }
  }

  async function tick() {
    await step('Notes de mise à jour', publishNotes);
    await step('Affichage DEFCON', syncDefcon);
  }

  // Passages successifs, jamais en parallèle : le suivant est programmé après la fin du précédent.
  function start(pollMs) {
    const loop = async () => {
      await tick();
      timer = setTimeout(loop, pollMs);
    };
    loop();
  }

  const stop = () => clearTimeout(timer);

  return { tick, start, stop };
}
