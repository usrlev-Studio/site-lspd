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

const bot = createBot({
  config, notes, state, log,
  getChannel: (id) => client.channels.fetch(id),
  fetchDefcon: () => fetchDefcon(config.siteUrl),
  setPresence: (text) => client.user.setPresence({ activities: [{ type: ActivityType.Custom, name: text, state: text }] }),
  save: (s) => saveState(config.stateFile, s),
});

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
