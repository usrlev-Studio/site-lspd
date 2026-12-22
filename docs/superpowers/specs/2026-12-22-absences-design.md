# Absences et congés : design (court)

## Intention
Remplacer le salon « absences » de Discord. Chaque agent déclare ses absences sur le site ; un gestionnaire les valide.
Les gestionnaires des absences voient un planning des absents pour savoir sur qui compter.

## Objectifs
- Un agent connecté déclare une absence (début, fin, motif) qui reste **en attente**.
- Une nouvelle permission **`absences.manage`** (« Gérer les absences ») permet de valider, refuser, modifier et supprimer.
- Un **planning mensuel par agent** (choix A des maquettes) montre les absences validées aux seuls détenteurs de `absences.manage` (décision utilisateur du 2026-12-22).

## Non-objectifs
- Pas de commentaire de refus, pas de notifications (Discord, e-mail), pas d'heures (journées entières seulement).
- Pas de visibilité publique : tout est derrière la connexion.

## Anti-objectifs (échec même si « ça marche »)
- Un motif visible par d'autres que l'agent concerné et les gestionnaires.
- Un gestionnaire qui traite sa propre absence ou celle d'un grade égal ou supérieur.
- Du style ou du script en ligne (CSP stricte du site).

## Règles décidées avec l'utilisateur
- **Agent** : déclare ; annule sa demande tant qu'elle est en attente ; une fois validée, seul un gestionnaire la change.
- **Gestionnaire** (`admin.access` + `absences.manage`) : ne traite que les agents de grade inférieur au sien
  (même règle que les comptes : `canManageUser`), jamais les siennes.
- **Journal** : validation, refus, modification et suppression par un gestionnaire sont tracées.
- **Planning** : absences **validées** seulement ; nom, grade, dates ; **pas de motif**.
- **Motif** : visible uniquement par l'agent et les gestionnaires habilités.
- **En attente** : visible uniquement par l'auteur et les gestionnaires habilités.

## Propositions validées par l'utilisateur
- Pages : « Absences » dans « Mon espace » : « Mes demandes » (déclarer + suivi) pour tous, onglet « Planning » pour les gestionnaires seulement ;
  « Absences » dans l'administration (en attente en haut avec Valider / Refuser, puis validées modifiables / supprimables).
- Navigation mois précédent / suivant ; jour courant en bleu.
- Mobile : le planning devient une liste « Absents aujourd'hui » puis « À venir ».
- Le tableau de bord admin affiche le nombre de demandes en attente.
- Validation : début >= aujourd'hui, fin >= début, durée <= 90 jours, motif 1 à 200 caractères,
  pas de chevauchement avec une autre absence en attente ou validée du même agent.

## Approches considérées (dessin du planning)
1. **Tableau HTML, chaque absence = une cellule `colspan`** (retenu) : sémantique, accessible, aucun style en ligne, pas de JS.
2. Grille CSS avec ~62 classes générées (`.from-N`, `.to-N`) : marche avec la CSP, mais plus lourd et moins accessible.
3. Rendu côté client en JS : inutile, plus de surface d'attaque.

## Choix laissés au constructeur (signalés comme miens)
- Table `absences (id, user_id → users ON DELETE CASCADE, start_date TEXT 'YYYY-MM-DD', end_date TEXT, reason TEXT,
  status 'pending'|'approved'|'refused', decided_by, decided_at, created_at, updated_at)`, ajoutée par une migration
  (3e entrée de `MIGRATIONS`). **Décision utilisateur : la migration ne donne `absences.manage` à aucun grade** ;
  elle s'attribue à la main dans l'administration des grades. (Les rôles staff Fondateur et Admin ont déjà toutes
  les permissions par construction, `permissionsOf`.) Même règle pour une base neuve : le seed des grades
  n'inclut pas `absences.manage`.
- « Aujourd'hui » est calculé dans le fuseau **Europe/Paris** (joueurs en France), pas en UTC.
- Planning : agents **actifs** uniquement, triés par grade puis nom ; une absence à cheval sur deux mois est coupée au mois affiché.
- Les absences refusées restent dans « Mes absences » de l'agent ; un gestionnaire peut les supprimer.
- **Fondateur** : personne n'a d'autorité sur lui, donc son absence est **validée directement** (sinon bloquée à jamais).
- La page de gestion est dans l'administration : il faut `admin.access` **et** `absences.manage`, comme les autres sections.
