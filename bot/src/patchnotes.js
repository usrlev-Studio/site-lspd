import { readFileSync } from 'node:fs';

// Notes de mise à jour (bot/patchnotes.json), de la plus ancienne à la plus récente.
const ID = /^\d{4}-\d{2}-\d{2}(-\d{1,2})?$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_ITEMS = 20;
const NAVY = 0x0c2340;

const validNote = (n) => n && typeof n === 'object' && ID.test(n.id) && DATE.test(n.date)
  && typeof n.title === 'string' && n.title.length > 0 && n.title.length <= 200
  && Array.isArray(n.items) && n.items.length > 0 && n.items.length <= MAX_ITEMS
  && n.items.every((i) => typeof i === 'string' && i.length > 0 && i.length <= 300);

export function parsePatchnotes(data) {
  if (!Array.isArray(data) || !data.every(validNote) || new Set(data.map((n) => n.id)).size !== data.length) {
    throw new Error('notes de mise à jour invalides');
  }
  return data.map(({ id, date, title, items }) => ({ id, date, title, items: [...items] }));
}

export const loadPatchnotes = (file) => parsePatchnotes(JSON.parse(readFileSync(file, 'utf8')));

// Sans état (premier démarrage), seule la plus récente est publiée : les anciennes sont tenues pour faites.
export function planNotes(notes, posted) {
  const done = posted ?? notes.slice(0, -1).map((n) => n.id);
  const seen = new Set(done);
  return { publish: notes.filter((n) => !seen.has(n.id)), posted: [...done] };
}

export function noteEmbed(note) {
  const [, y, m, d] = DATE.exec(note.date);
  return {
    title: note.title,
    description: note.items.map((i) => `• ${i}`).join('\n'),
    color: NAVY,
    footer: { text: `Mise à jour du ${d}/${m}/${y}` },
  };
}
