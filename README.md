# LSPD — site du Los Santos Police Department (jeu de rôle)

Site public (annonces) et espace agent (hiérarchie, documents, annonces internes, compte) avec panel
d'administration. Node.js + Express + SQLite, pages rendues côté serveur.

## Prérequis

- Node.js **24** ou plus récent, npm.

## Installation

```sh
npm ci
```

## Configuration (`.env`)

Copier le modèle puis le compléter :

```sh
cp .env.example .env
```

`npm start` lit `.env` s'il existe (les variables déjà définies dans l'environnement restent prioritaires).

| Variable | Rôle | Valeur conseillée |
|---|---|---|
| `NODE_ENV` | Mode d'exécution : `production`, `development` ou `test` (`production` active le cache des vues) | `production` |
| `HOST` | Adresse d'écoute | `127.0.0.1` (seul le proxy est exposé) |
| `PORT` | Port d'écoute | `3000` |
| `DB_FILE` | Fichier de la base SQLite | `data/lspd.db` |
| `UPLOADS_DIR` | Dossier des images envoyées | `data/uploads` |
| `COOKIE_SECURE` | `true` : cookie de session `__Host-` réservé à HTTPS ; `false` seulement en local sans HTTPS | `true` |
| `TRUST_PROXY` | Nombre de proxys de confiance devant le site (`false` si aucun) ; `true` est refusé | `1` derrière nginx |
| `TOTP_ENC_KEY` | Clé de chiffrement des secrets de double authentification : 64 caractères hexadécimaux | voir ci-dessous |

Générer `TOTP_ENC_KEY` (une seule fois) :

```sh
openssl rand -hex 32
# ou, sans openssl :
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Cette clé est un secret : ne jamais la commiter (`.env` est ignoré par git) et la sauvegarder à part.
La changer rend illisibles les doubles authentifications déjà activées : chaque compte concerné doit
alors être réinitialisé avec `npm run reset-account -- <email> --reset-totp`.

## Premier compte (Founder)

```sh
npm run create-founder
```

Le script demande l'email, le nom RP, le matricule, le grade RP et le mot de passe (12 à 128 caractères).
Le rôle Founder ne s'attribue qu'ainsi, en ligne de commande sur le serveur.

## Démarrage

```sh
npm start        # production
npm run dev      # développement (redémarre à chaque modification)
```

Au démarrage, une ligne indique l'adresse d'écoute et la mémoire résidente du processus.

## Récupération d'un compte

```sh
npm run reset-account -- <email> [--temp] [--password] [--reset-totp] [--rank "<grade>"]
```

- `--temp` : génère un mot de passe temporaire (affiché une fois, à changer à la connexion) ;
- `--password` : demande le nouveau mot de passe au clavier ;
- `--reset-totp` : désactive la double authentification ;
- `--rank "<grade>"` : change le grade RP.

Le verrouillage anti-bruteforce est levé et toutes les sessions du compte sont fermées.

## Tests

```sh
npm test         # tests unitaires et HTTP (node --test)
npm run e2e      # parcours navigateur (Playwright)
```

Avant le premier `npm run e2e` : `npx playwright install chromium`.
Les tests utilisent des bases temporaires, jamais `data/`.

## Sauvegarde

Tout l'état du site est dans le dossier `data/` (base `lspd.db` et images `uploads/`) :

- **serveur arrêté** : copier le dossier `data/` en entier ;
- **serveur en marche** : ne pas copier `lspd.db` à chaud (mode WAL) ; utiliser la sauvegarde SQLite, puis
  copier `data/uploads/` :

  ```sh
  node -e "const D=require('better-sqlite3');new D('data/lspd.db',{readonly:true}).backup('sauvegarde-lspd.db').then(()=>console.log('ok'))"
  ```

Sauvegarder aussi `.env` (surtout `TOTP_ENC_KEY`) dans un endroit sûr, séparément.
Restauration : serveur arrêté, remettre `data/` (et `.env`) puis redémarrer.

## Notes de déploiement

- Derrière nginx (HTTPS) : `proxy_set_header Host $host;` (le contrôle CSRF compare l'en-tête `Origin` à
  l'hôte), `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` et
  `client_max_body_size 3m;` (images jusqu'à 2 Mo).
- `TRUST_PROXY=1` avec un seul proxy : sinon tous les visiteurs partagent l'adresse de nginx et les limites
  anti-bruteforce par IP s'appliquent à tout le monde à la fois.
- `COOKIE_SECURE=true` (le site doit être servi en HTTPS), `NODE_ENV=production`, `HOST=127.0.0.1`.
- Le processus s'arrête volontairement sur erreur fatale : le faire relancer par le superviseur
  (systemd `Restart=always`), sous un utilisateur dédié non root.
- Lancer le site avec `npm start`, ou reprendre ses options dans l'`ExecStart` de systemd :
  `node --max-semi-space-size=2 --env-file-if-exists=.env src/server.js`. Sans `--max-semi-space-size=2`, V8
  laisse grossir son tas (sans fuite) et la mémoire dépasse 150 Mo après quelques milliers de requêtes.
- Mémoire mesurée **sous Windows** (à refaire sur le VPS) avec `npm start` : ~80 Mo au démarrage, ~90 Mo après
  plusieurs milliers de requêtes ; une image envoyée ajoute un pic d'environ 33 Mo (une image à la fois).
