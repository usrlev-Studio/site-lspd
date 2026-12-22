import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// État du bot : identifiant du message DEFCON, notes déjà publiées. Absent, illisible ou champ mal formé :
// le champ est ignoré (message DEFCON recréé, ou seule la note la plus récente publiée).
export function loadState(file) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
  const state = {};
  if (typeof data?.defconMessageId === 'string' && /^\d{1,20}$/.test(data.defconMessageId)) {
    state.defconMessageId = data.defconMessageId;
  }
  if (Array.isArray(data?.postedNotes) && data.postedNotes.every((id) => typeof id === 'string')) {
    state.postedNotes = data.postedNotes;
  }
  return state;
}

// Écriture atomique : un arrêt brutal ne laisse jamais un fichier à moitié écrit.
export function saveState(file, state) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, file);
}
