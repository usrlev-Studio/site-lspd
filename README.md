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

## Déploiement avec Docker (recommandé)

L'image embarque Node 24 : le Node du serveur n'est pas utilisé. Le conteneur tourne en utilisateur non root
(uid 10001, distinct des comptes du serveur), système de fichiers en lecture seule, sans capacités, limité à 256 Mo, relancé automatiquement.

```sh
git clone <dépôt> /opt/lspd && cd /opt/lspd
cp .env.example .env              # renseigner TOTP_ENC_KEY, TRUST_PROXY=1
chmod 600 .env
mkdir -p data && chown 10001:10001 data && chmod 700 data
docker compose up -d --build
docker compose exec lspd node scripts/create-founder.js
```

Le site écoute sur `127.0.0.1:3300` (seul nginx y accède) ; `HOST` et `PORT` du `.env` sont remplacés par
`docker-compose.yml`. Mise à jour : `git pull && docker compose up -d --build`. Les notes ci-dessous (nginx,
`TRUST_PROXY`, sauvegarde) restent valables ; la partie systemd ne sert que sans Docker.

### Sauvegarde automatique (Docker)

`deploy/sauvegarde.sh` fait une copie à chaud cohérente de la base (vérifiée par `integrity_check`) et des
images, dans `/var/backups/lspd/lspd-AAAAMMJJ-HHMM.tar.zst` (root, 600), et garde 14 jours. `.env` n'y est pas :
garder `TOTP_ENC_KEY` à part (gestionnaire de mots de passe). Tâche quotidienne, `/etc/cron.d/lspd-backup` :

```
45 4 * * * root bash /opt/lspd/deploy/sauvegarde.sh >> /var/log/lspd-backup.log 2>&1
```

Restauration (le site est arrêté pendant l'opération) :

```sh
cd /opt/lspd && R=$(mktemp -d)
tar --zstd -xf /var/backups/lspd/lspd-<date>.tar.zst -C "$R"
docker compose stop lspd
rm -f data/lspd.db data/lspd.db-wal data/lspd.db-shm   # supprimer aussi -wal/-shm, sinon base corrompue
cp "$R/lspd.db" data/lspd.db && rm -rf data/uploads && cp -a "$R/uploads" data/uploads
chown -R 10001:10001 data && docker compose start lspd && rm -rf "$R"
```

Ces archives restent sur le VPS : en copier régulièrement une ailleurs (`scp root@<vps>:/var/backups/lspd/… .`).

### Bot Discord (`bot/`)

Second conteneur (`lspd-bot`, mêmes protections, 128 Mo, aucun port). Il lit le niveau DEFCON sur
`http://lspd:3000/api/defcon` (réseau interne Docker) toutes les 5 secondes. Il l'affiche dans son statut et dans un
message unique du salon DEFCON, modifié à chaque changement. Il publie aussi dans le salon des notes chaque note de
`bot/patchnotes.json` pas encore envoyée, au démarrage donc après chaque déploiement (premier démarrage : la plus
récente seulement). Son état est dans `bot-data/state.json`.

```sh
mkdir -p bot-data && chown 10001:10001 bot-data && chmod 700 bot-data
cp bot/.env.example bot/.env && chmod 600 bot/.env   # jeton du bot et identifiants des deux salons
docker compose up -d --build bot
docker compose logs -f bot
```

Sans `bot/.env` complet, le bot s'arrête proprement et le site n'est pas affecté. Côté Discord, il lui faut dans
les deux salons : voir le salon, envoyer des messages, intégrer des liens. Nouvelle note : ajouter une entrée à
la fin de `bot/patchnotes.json` (`id` unique, ex. `2026-12-24` ou `2026-12-24-2`), puis déployer.
Tests du bot : inclus dans `npm test`.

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
- **Permissions des fichiers (VPS partagé)** : `data/lspd.db` (hashes, emails, secrets TOTP chiffrés), les images et
  `.env` (`TOTP_ENC_KEY`) ne doivent être lisibles que par l'utilisateur du site, sinon un autre utilisateur du
  serveur pourrait déchiffrer les secrets 2FA. Lancer le site par systemd avec un utilisateur dédié et `UMask=0077`,
  puis restreindre l'existant (`WorkingDirectory` est indispensable : `.env` et `data/` sont relatifs) :

  ```sh
  sudo useradd --system --home /srv/sitelspd --shell /usr/sbin/nologin lspd
  sudo chown -R lspd:lspd /srv/sitelspd
  sudo chmod 600 /srv/sitelspd/.env
  sudo chmod 700 /srv/sitelspd/data      # à refaire si data/ est créé plus tard
  ```

  `/etc/systemd/system/lspd.service` (adapter les chemins ; `which node` donne celui de Node) :

  ```ini
  [Unit]
  Description=Site LSPD
  After=network.target

  [Service]
  User=lspd
  Group=lspd
  WorkingDirectory=/srv/sitelspd
  Environment=NODE_ENV=production
  ExecStart=/usr/bin/node --max-semi-space-size=2 --env-file-if-exists=.env src/server.js
  UMask=0077
  Restart=always
  RestartSec=2

  [Install]
  WantedBy=multi-user.target
  ```

  Puis `sudo systemctl enable --now lspd`.
- **Envois de fichiers (nginx)** : toute requête authentifiée peut envoyer jusqu'à 2 Mo, mis en mémoire avant les
  contrôles de droits ; limiter donc le volume et la concurrence côté nginx (à adapter) :

  ```nginx
  # http { ... } : clé vide = pas de limite, donc seuls les POST sont comptés
  map $request_method $lspd_post_key { default ''; POST $binary_remote_addr; }
  limit_req_zone  $lspd_post_key zone=lspd_post:10m rate=5r/s;
  limit_conn_zone $binary_remote_addr zone=lspd_conn:10m;

  # server { ... }
  client_max_body_size 3m;
  location / {
      limit_req  zone=lspd_post burst=10 nodelay;
      limit_conn lspd_conn 10;
      proxy_pass http://127.0.0.1:3000;
  }
  ```
- Mémoire mesurée **sous Windows** (à refaire sur le VPS) avec `npm start` : ~80 Mo au démarrage, ~90 Mo après
  plusieurs milliers de requêtes ; une image envoyée ajoute un pic d'environ 33 Mo (une image à la fois).
