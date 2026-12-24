# Bot Discord LSPD : DEFCON et notes de mise à jour

## Intention
Le bot Discord existant du serveur (application déjà créée sur Discord, sans code) doit :
1. afficher le niveau DEFCON du site, à jour quand il change ;
2. publier les notes de mise à jour du site après chaque déploiement.

## Approches envisagées
- **Webhook Discord sans bot** : écarté, le bot existe déjà.
- **Le site prévient le bot (push)** : instantané, mais le bot doit écouter des connexions, avec une clé partagée. Écarté : une lecture toutes les 5 secondes suffit.
- **Le bot lit le site toutes les 5 secondes (retenu)** : simple, aucune écriture possible depuis le bot.

Notes de mise à jour : **rédigées par Claude à chaque déploiement** (choix B de l'utilisateur), pas depuis l'administration.

## Conception
- **Code** : dossier `bot/` du dépôt, Node 24 ESM, discord.js, `package.json` propre (l'image du site ne change pas).
- **Hébergement** : service `lspd-bot` dans `docker-compose.yml`, aucun port publié, mêmes protections que le site (lecture seule, utilisateur non root, `cap_drop`, mémoire limitée). Volume `./bot-data` pour son état.
- **Secrets** : `bot/.env` sur le VPS (`DISCORD_TOKEN`, `DEFCON_CHANNEL_ID`, `PATCHNOTES_CHANNEL_ID`), ignoré par git ; `bot/.env.example` versionné.
- **DEFCON côté site** : nouvelle route publique en lecture seule `GET /api/defcon` → `{ level, label, message, updatedAt }`. Information déjà publique (bandeau). Le bot l'appelle par le réseau interne Docker (`http://lspd:3000`).
- **DEFCON côté Discord** :
  - statut du bot « DEFCON 2 · Alerte élevée » ;
  - un seul message dans #defcon, en encart coloré selon le niveau, modifié à chaque changement (recréé s'il a été supprimé).
- **Notes de mise à jour** :
  - fichier `bot/patchnotes.json` (liste `{ id, date, title, items[] }`), complété à chaque déploiement ;
  - au démarrage du bot (donc après chaque déploiement), chaque note non encore publiée part dans #patchnotes ;
  - premier démarrage sans état : seule la note la plus récente est publiée (pas de rafale).
- **État** : `bot-data/state.json` (identifiant du message DEFCON, notes déjà publiées).
- **Robustesse** : site injoignable ou Discord en erreur → journalisé, nouvel essai au passage suivant, pas d'arrêt du bot.
- **Droits Discord** : intent `Guilds` uniquement ; dans les deux salons : voir, envoyer, intégrer des liens.

## Non-objectifs
Pas de commandes, pas d'écriture sur le site, pas de liaison de comptes Discord ↔ site.

## Tests
- Logique du bot testée sans Discord (formatage des encarts, choix des notes à publier, état).
- Route `/api/defcon` testée dans la suite du site.
- Essai réel sur Discord : seulement avec le jeton fourni par l'utilisateur.
