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
    let defcon;
    try {
      defcon = await fetchDefcon();
    } catch (err) {
      log(`DEFCON illisible sur le site : ${err.message}`);
      return;
    }
    setPresence(presenceText(defcon));
    const key = JSON.stringify(defcon);
    if (key === lastDefcon) return;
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

  // Chaque partie échoue seule et sera retentée au passage suivant.
  async function tick() {
    try {
      await publishNotes();
    } catch (err) {
      log(`Échec des notes de mise à jour : ${err.message}`);
    }
    try {
      await syncDefcon();
    } catch (err) {
      log(`Échec de l'affichage DEFCON : ${err.message}`);
    }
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
