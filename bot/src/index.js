import { ActivityType, Client, Events, GatewayIntentBits } from 'discord.js';
import { loadConfig } from './config.js';
import { fetchDefcon } from './defcon.js';
import { loadPatchnotes } from './patchnotes.js';
import { loadState, saveState } from './state.js';
import { createBot } from './bot.js';

const log = (msg) => console.log(`[bot] ${msg}`);

// Configuration absente ou incomplète : arrêt propre (code 0), Docker ne relance pas en boucle.
let config;
try {
  config = loadConfig(process.env);
} catch (err) {
  log(`désactivé : ${err.message}`);
  process.exit(0);
}

const notes = loadPatchnotes(new URL('../patchnotes.json', import.meta.url));
const state = loadState(config.stateFile);
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

// Le bot n'envoie son statut qu'au changement de niveau ; Discord l'oublie après une reconnexion complète,
// il est donc renvoyé à chaque nouvelle session.
let presence = null;
const applyPresence = () => {
  if (presence) client.user.setPresence({ activities: [{ type: ActivityType.Custom, name: presence, state: presence }] });
};

const bot = createBot({
  config, notes, state, log,
  getChannel: (id) => client.channels.fetch(id),
  fetchDefcon: () => fetchDefcon(config.siteUrl),
  setPresence: (text) => {
    if (text === presence) return; // déjà affiché (ex. le message DEFCON a échoué et sera retenté)
    presence = text;
    applyPresence();
  },
  save: (s) => saveState(config.stateFile, s),
});

client.on(Events.ShardReady, applyPresence);
client.once(Events.ClientReady, () => {
  log(`connecté en tant que ${client.user.tag}`);
  bot.start(config.pollMs);
});
client.on(Events.Error, (err) => log(`erreur Discord : ${err.message}`));
process.on('unhandledRejection', (err) => log(`erreur non gérée : ${err?.message ?? err}`));

const shutdown = () => {
  bot.stop();
  client.destroy().finally(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

try {
  await client.login(config.token);
} catch (err) {
  // Jeton refusé : inutile de relancer. Autre erreur (réseau) : code 1, Docker relance.
  log(`connexion à Discord impossible : ${err.message}`);
  await client.destroy();
  process.exitCode = err.code === 'TokenInvalid' ? 0 : 1;
}
