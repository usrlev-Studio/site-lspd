# Site LSPD — Conception

Date : 2026-12-11

## 1. Intention

Site web pour le LSPD (Los Santos Police Department) d'un serveur de jeu de rôle.
Deux usages :

- **Vitrine publique** : page d'accueil avec annonces, infos et actualités du département.
- **Espace agent** (connexion obligatoire) : documents de référence pour les agents en jeu —
  droits Miranda, hiérarchie, codes radio, et autres documents ajoutés au fil du temps.

Le propriétaire veut une **sécurité maximale de la structure du site** : ce n'est pas une
option, c'est une exigence de conception. Le site sera hébergé sur son **VPS existant**, qui
fait déjà tourner d'autres services (dont un studio de seeding) : le site doit être léger et
ne rien perturber.

## 2. Objectifs

- Accueil public lisible avec les dernières annonces / infos / actus.
- Comptes individuels par agent : email fictif (ex. `j.martinez@lspd.gov`) + mot de passe.
- Permissions **par grade** ; les grades sont entièrement gérables depuis un panel admin
  (ajouter, supprimer, renommer, réordonner, régler les permissions).
- Panel admin visible uniquement pour les grades qui ont la permission « accès admin », et
  dans ce panel, seules les sections autorisées par le grade.
- Pages de documents éditables depuis le panel, chacune avec un grade minimum de lecture.
- Hiérarchie générée automatiquement depuis les comptes et les grades.

## 3. Non-objectifs (pour cette version)

- Pas d'outils opérationnels (rapports d'intervention, casiers judiciaires, amendes, MDT).
  L'architecture doit pouvoir les accueillir plus tard, mais ils ne sont pas construits.
- Pas d'inscription publique, pas de candidature en ligne.
- Pas de lien avec le serveur de jeu (pas de synchro FiveM/Discord).
- Pas d'envoi d'emails : les emails sont fictifs et servent uniquement d'identifiant.

## 4. Anti-objectifs (échec même si « ça marche »)

- Un visiteur non connecté peut lire du contenu de l'espace agent, ou un agent peut lire un
  document au-dessus de son grade.
- Un agent peut s'attribuer ou attribuer des droits qu'il n'a pas (élévation de privilèges).
- Mots de passe récupérables en clair, ou identifiants présents dans le code client.
- Le site consomme assez de ressources pour gêner les autres services du VPS, ou a des
  droits sur le reste du VPS.
- On se retrouve sans aucun compte ayant tous les droits (verrouillage définitif).
- Un agent peut deviner qui est Founder ou Admin à partir du site.

## 5. Contraintes

- Hébergement : VPS du propriétaire, à côté d'autres services. Budget ressources visé :
  ~100 Mo disque (hors images), ~60–100 Mo RAM.
- Aucun déploiement ni modification du VPS sans l'accord explicite du propriétaire.
- Interface en **français**. Les noms de grades par défaut sont en anglais (hiérarchie LSPD).
- Langue des commits : français, format `type: description courte`.
- Zéro code mort, `npm audit` sans faille connue, tout fix testé.

## 6. Approches envisagées

| Approche | Pour | Contre |
|---|---|---|
| 1. Site statique, comptes dans le code | Trivial, gratuit | Identifiants lisibles par tous : aucune vraie protection |
| **2. Serveur Node.js + SQLite sur le VPS** ✅ | Vraie sécurité côté serveur, contrôle total, léger, extensible | Un service à maintenir sur le VPS |
| 3. Site statique + Supabase/Firebase | Pas de serveur à gérer | Dépendance à un tiers, panel moins sur mesure, règles d'accès à configurer chez eux |

**Choix du propriétaire : approche 2**, car c'est la seule qui protège vraiment l'espace
agent tout en gardant le contrôle complet sur son VPS.

## 7. Décisions du propriétaire

- Approche 2, hébergée sur son VPS existant.
- Comptes individuels avec email fictif + mot de passe.
- Sécurité maximale de la structure du site.
- Grades = niveaux de permissions ; on peut **ajouter et supprimer** des grades.
- Le panel admin n'apparaît qu'aux grades ayant « accès admin ».
- Ordre d'autorité, du plus haut au plus bas : **Founder > Admin > Sécurité Intérieure >
  Chief of Police > … > Cadet**.
- **Founder** = le propriétaire du site. Ce n'est pas un grade mais une super-permission
  cachée sur son compte ; il a aussi un grade RP, qui est la seule chose visible de lui.
- **Admin** (proposition de Claude, acceptée) : rôle staff caché, comme Founder, cumulé avec
  un grade RP. **Sécurité Intérieure** : grade RP visible, le plus haut de la hiérarchie RP.
- Style visuel : **B — Tactique (sombre)** : fond très sombre (#0d1117), accents bleu
  (#3b82f6) et rouge (#ef4444) façon gyrophare, touches « terminal » (police monospace pour
  les étiquettes, dates, statuts), cartes sombres à bordure fine. Le logo est un écusson
  générique dessiné pour le site (pas de reprise d'un logo existant du jeu).

## 8. Fonctionnement

### 8.1 Pages publiques
- **Accueil** : annonces publiques les plus récentes, avec un type (Annonce / Info / Actu) et
  une image optionnelle ; pagination.
- **Détail d'une annonce**.
- **Connexion**.

### 8.2 Espace agent (connecté)
- **Hiérarchie** : grades dans l'ordre, avec les agents actifs de chaque grade
  (nom RP, matricule, photo optionnelle).
- **Documents** : liste des pages lisibles par le grade de l'agent, puis lecture.
  Contenu de départ : *Droits Miranda* et *Codes radio* (10-codes usuels), pré-remplis.
- **Annonces internes** : annonces visibles uniquement par les agents connectés.
- **Mon compte** : changer son mot de passe, activer/désactiver la double authentification.

### 8.3 Panel admin
Visible seulement avec « accès admin ». Chaque section nécessite en plus sa permission :

| Permission | Section |
|---|---|
| `admin.access` | Afficher le panel |
| `announcements.manage` | Annonces : créer / modifier / supprimer |
| `pages.manage` | Documents : créer / modifier / supprimer, choisir le grade minimum |
| `users.manage` | Comptes : créer, modifier, désactiver, réinitialiser le mot de passe / la 2FA |
| `ranks.manage` | Grades : ajouter, supprimer, renommer, réordonner, régler les permissions |
| `audit.view` | Journal des actions admin |

### 8.4 Rôles staff, grades et règles d'autorité

**Deux couches indépendantes sur chaque compte :**

1. **Grade RP** (obligatoire) : visible dans la hiérarchie, porte des permissions.
2. **Rôle staff** (optionnel, **jamais affiché** nulle part côté agents : ni hiérarchie, ni
   profil, ni listes) : `founder` ou `admin`.

**Rôles staff (fixes, définis dans le code, ni supprimables ni renommables) :**

- **Founder** : toutes les permissions, y compris celles réservées au Founder. Personne
  d'autre ne peut voir, modifier, désactiver, rétrograder ou réinitialiser un compte Founder.
  Attribution **uniquement en ligne de commande** sur le serveur. Il doit toujours exister au
  moins un Founder actif.
- **Admin** : toutes les permissions du panel. Seul un Founder peut donner ou retirer le
  rôle Admin, et gérer un compte Admin.

**Niveau d'autorité d'un compte** = le plus haut entre son rôle staff et son grade RP, dans
l'ordre : Founder > Admin > grades RP selon leur position.
**Permissions d'un compte** = celles de son rôle staff (s'il en a un) + celles de son grade.

**Grades RP :**
- Chaque grade a une **position** (ordre hiérarchique) et un ensemble de permissions.
- Grades par défaut, du plus bas au plus haut : Cadet, Officer I, Officer II, Officer III,
  Sergeant I, Sergeant II, Lieutenant, Captain, Commander, Deputy Chief, Assistant Chief,
  Chief of Police, Sécurité Intérieure. Par défaut, Sécurité Intérieure et Chief of Police
  ont toutes les permissions du panel ; les autres n'en ont aucune (les gradés les distribuent).
- Tous les grades RP sont gérables (ajout, suppression, renommage, ordre, permissions),
  y compris le plus haut, par quelqu'un d'autorité suffisante (Admin ou Founder pour le haut
  de la hiérarchie).

**Règles d'autorité (vérifiées côté serveur à chaque requête) :**
- On ne peut **agir que sur ce qui est strictement en dessous de son niveau d'autorité** :
  grades plus bas, comptes de niveau plus bas, attribution d'un grade plus bas.
- On ne peut **pas donner une permission qu'on n'a pas**.
- Personne ne peut modifier son propre grade, son propre rôle ni ses propres permissions
  (le Founder change son propre grade RP en ligne de commande s'il le souhaite).
- **Suppression d'un grade** qui a des agents : il faut choisir un grade de destination
  (lui aussi strictement inférieur à son niveau) ; aucun agent ne reste sans grade.
- Masquer un bouton n'est jamais la seule protection.
- Le **journal d'audit** affiche l'auteur d'une action par son nom RP, sans révéler son rôle staff.

**Commandes serveur :**
- `npm run create-founder` : crée un compte Founder (email, nom RP, grade RP, mot de passe).
- `npm run reset-account` : réinitialise le mot de passe et/ou la double authentification
  d'un compte (récupération si un Founder est bloqué).

### 8.5 Comptes
- Champs : email fictif (identifiant unique), nom RP, prénom RP, matricule, grade, photo
  optionnelle, actif/désactivé.
- Création uniquement par un admin avec `users.manage`. Un **mot de passe temporaire** est
  généré et affiché une seule fois à l'admin ; l'agent doit le changer à la première connexion.
- Les comptes sont **désactivés** plutôt que supprimés (historique du journal conservé).
- **Premier compte** : le Founder, créé en ligne de commande (`npm run create-founder`).
  Aucune page web ne permet de créer un Founder.

### 8.6 Contenu (annonces et documents)
- Rédaction en **Markdown** (zone de texte + aperçu), converti en HTML côté serveur puis
  **nettoyé** (liste blanche de balises) avant affichage.
- Annonce : titre, type (Annonce / Info / Actu), contenu, image optionnelle, visibilité
  (publique ou agents uniquement), auteur, dates.
- Document : titre, contenu, grade minimum de lecture, ordre d'affichage.

## 9. Sécurité (exigences)

- **Mots de passe** : hachage Argon2id ; longueur minimale 12 caractères ; refus des mots de
  passe trop courants.
- **Double authentification (TOTP)** : obligatoire pour tout compte ayant `admin.access`
  (configurée à la première connexion), optionnelle pour les autres. Codes de secours fournis.
- **Sessions** : stockées côté serveur ; cookie `HttpOnly`, `Secure`, `SameSite=Lax`,
  préfixe `__Host-` ; identifiant régénéré à la connexion ; expiration après inactivité ;
  toutes les sessions d'un compte invalidées au changement de mot de passe, de grade ou à la
  désactivation.
- **Anti-bruteforce** : limitation par IP et par compte sur la connexion et la 2FA ; blocage
  temporaire progressif ; message d'erreur identique que l'email existe ou non.
- **CSRF** : jeton sur tous les formulaires et requêtes qui modifient des données.
- **En-têtes** : CSP stricte (pas de script inline, pas de domaine externe), HSTS,
  `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors 'none'`.
- **Entrées** : validation de chaque champ par schéma côté serveur ; requêtes SQL toujours
  paramétrées ; échappement automatique des gabarits.
- **Images** : types acceptés JPEG/PNG/WebP, 2 Mo max ; vérification du contenu réel puis
  **ré-encodage** (supprime les métadonnées et tout contenu caché) ; nom de fichier généré
  par le serveur ; servies avec le bon type et sans exécution possible.
- **Autorisation** : vérification de la permission et des règles d'autorité (§8.4) sur
  chaque route, côté serveur.
- **Journal d'audit** : chaque action admin (qui, quoi, cible, date, IP) ; lecture seule,
  non modifiable depuis le site.
- **Erreurs** : aucune trace technique affichée à l'utilisateur ; erreurs journalisées côté
  serveur ; le processus ne plante pas sur une erreur non gérée.
- **Secrets** : clé de session et configuration dans un fichier `.env` hors du dépôt ;
  `.env.example` fourni.
- **Dépendances** : peu nombreuses, maintenues, `npm audit` propre.
- **Avant mise en ligne** : audit de sécurité en 3 phases (lister → prouver chaque faille →
  corriger → rejouer).

## 10. Choix techniques (décidés par Claude, à corriger si besoin)

- **Node.js LTS + Express**, pages **rendues côté serveur** (gabarits avec échappement
  automatique) : pas de framework front ni d'étape de build, CSP stricte facile, très léger.
  Un peu de JavaScript côté client uniquement là où c'est utile (aperçu Markdown, confirmations).
- **SQLite** (un seul fichier) : largement suffisant pour quelques dizaines d'agents, rien à
  installer sur le VPS, sauvegarde = copie du fichier.
- **Tests** : tests automatisés des règles de permissions et d'autorité, de l'authentification
  et des protections (CSRF, bruteforce, upload) ; tests navigateur Playwright des parcours
  principaux.
- **Déploiement** (uniquement avec l'accord du propriétaire) : service système dédié avec un
  utilisateur sans privilèges, écoute uniquement en local, derrière le reverse proxy existant
  du VPS en HTTPS sur un sous-domaine ; sauvegarde quotidienne de la base et des images.

### Infos VPS (à recueillir au déploiement)
Système, Docker ou systemd, reverse proxy (nginx/Caddy/Traefik) et présence de Cloudflare
sont **inconnus pour l'instant**. Le site est construit et testé **en local d'abord**.
Conséquences pour la construction :
- La confiance accordée au proxy pour l'IP réelle du visiteur est **configurable** dans
  `.env` (désactivée par défaut). Elle sera réglée au déploiement selon le proxy réel.
  Les limites anti-bruteforce par IP en dépendent.
- Le budget mémoire (~60–100 Mo) est une **cible**, pas une limite stricte. Une limite système
  avec marge sera posée au déploiement.
- Les bibliothèques à binaire compilé (Argon2, SQLite, images) doivent fournir des binaires
  précompilés pour Linux x64 et arm64.

## 11. Laissé au constructeur

- Structure des dossiers, découpage du code, choix précis des bibliothèques (en respectant
  §9 et §10).
- Durées exactes (expiration de session, paliers de blocage) dans des valeurs raisonnables.
- Liste précise des codes radio et texte des droits Miranda de départ (version US classique,
  traduite en français).
- Détails visuels dans le cadre du style B.
