// Niveau DEFCON lu sur le site (GET /api/defcon) et mis en forme pour Discord.
// Couleurs identiques aux pastilles du bandeau du site.
const COLORS = { 5: 0x3ccf7f, 4: 0x5aa9ff, 3: 0xf2c230, 2: 0xff8a2a, 1: 0xff4d57 };
const TIMEOUT_MS = 5000;

const isText = (v, max) => typeof v === 'string' && v.length <= max;

export function parseDefcon(body) {
  const ok = body && typeof body === 'object' && Number.isInteger(body.level) && body.level >= 1 && body.level <= 5
    && isText(body.label, 60) && body.label.length > 0 && isText(body.message, 1000)
    && (body.updatedAt === null || Number.isInteger(body.updatedAt));
  if (!ok) throw new Error('réponse DEFCON invalide');
  return { level: body.level, label: body.label, message: body.message, updatedAt: body.updatedAt };
}

export async function fetchDefcon(siteUrl, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl(new URL('/api/defcon', siteUrl),
    { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`site : HTTP ${res.status}`);
  return parseDefcon(await res.json());
}

export const presenceText = (d) => `DEFCON ${d.level} · ${d.label}`;

export const defconEmbed = (d) => ({
  title: presenceText(d),
  description: d.message || 'Aucune consigne particulière.',
  color: COLORS[d.level],
  footer: { text: 'Niveau d\'alerte du LSPD' },
  timestamp: d.updatedAt === null ? undefined : new Date(d.updatedAt).toISOString(),
});
