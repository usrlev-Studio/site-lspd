import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// URL d'un fichier de public/ suivie d'une empreinte de son contenu (`/css/app.css?v=…`). Chaque déploiement qui
// modifie le fichier change donc son URL : ni le navigateur ni Cloudflare ne peuvent resservir l'ancienne version.
// Les chemins viennent uniquement des vues ; l'empreinte est calculée une fois par fichier.
export function assetUrl(publicDir) {
  const cache = new Map();
  return (path) => {
    if (!cache.has(path)) {
      const hash = createHash('sha256').update(readFileSync(join(publicDir, path))).digest('hex').slice(0, 10);
      cache.set(path, `${path}?v=${hash}`);
    }
    return cache.get(path);
  };
}
