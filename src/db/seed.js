import { PERMISSIONS } from '../authz/permissions.js';
import { createPage } from '../models/pages.js';

const RANK_NAMES = ['Cadet', 'Officer I', 'Officer II', 'Officer III', 'Sergeant I', 'Sergeant II', 'Lieutenant',
  'Captain', 'Commander', 'Deputy Chief', 'Assistant Chief', 'Chief of Police', 'Sécurité Intérieure'];

const MIRANDA = `Lors d'une arrestation, l'agent doit lire ces droits à la personne interpellée **avant tout interrogatoire**.

> Vous avez le droit de garder le silence.
>
> Tout ce que vous direz pourra être retenu contre vous devant un tribunal.
>
> Vous avez le droit à la présence d'un avocat pendant les interrogatoires.
>
> Si vous n'avez pas les moyens de vous offrir un avocat, un avocat vous sera commis d'office.
>
> **Avez-vous compris ces droits ?**

## Rappels

- Noter l'heure de la lecture des droits dans le rapport d'arrestation.
- Si la personne ne répond pas ou semble ne pas comprendre, reformuler simplement et le consigner.
- Si la personne garde le silence, l'interrogatoire s'arrête.
- Si la personne demande un avocat, l'interrogatoire s'arrête jusqu'à sa présence.
- Les droits doivent être relus si l'interrogatoire reprend après une longue interruption.
`;

const RADIO_CODES = `## Codes de situation

| Code | Signification |
| --- | --- |
| Code 1 | Se rendre sur place sans gyrophare ni sirène |
| Code 2 | Se rendre sur place rapidement, sans sirène |
| Code 3 | Urgence : gyrophares et sirène |
| Code 4 | Situation sous contrôle, plus d'assistance nécessaire |

## 10-codes usuels

| Code | Signification |
| --- | --- |
| 10-1 | Réception faible |
| 10-2 | Réception bonne |
| 10-3 | Cessez d'émettre (priorité radio) |
| 10-4 | Reçu, compris |
| 10-5 | Relayer le message |
| 10-6 | Occupé |
| 10-7 | Hors service, indisponible |
| 10-8 | En service, disponible pour une affectation |
| 10-9 | Répétez |
| 10-10 | Hors service mais joignable par radio |
| 10-11 | Parlez plus lentement |
| 10-12 | Visiteurs ou civils présents |
| 10-13 | Conditions météo et routières |
| 10-15 | Suspect en garde à vue |
| 10-16 | Transport de prisonnier |
| 10-20 | Position (localisation) |
| 10-21 | Appelez par téléphone |
| 10-22 | Ignorez le dernier message |
| 10-23 | Arrivé sur les lieux de l'intervention |
| 10-24 | Mission terminée |
| 10-27 | Vérification de permis de conduire |
| 10-28 | Vérification de plaque d'immatriculation |
| 10-29 | Vérification de casier / recherche de mandat |
| 10-30 | Usage illégal de la radio |
| 10-31 | Crime en cours |
| 10-32 | Individu armé |
| 10-33 | Urgence : agent en danger |
| 10-34 | Alarme déclenchée |
| 10-37 | Véhicule suspect |
| 10-38 | Contrôle routier |
| 10-41 | Début de patrouille |
| 10-42 | Fin de patrouille, retour au poste |
| 10-50 | Accident de la route |
| 10-51 | Dépanneuse nécessaire |
| 10-52 | Ambulance nécessaire |
| 10-53 | Route bloquée |
| 10-55 | Conduite en état d'ivresse suspectée |
| 10-57 | Délit de fuite |
| 10-60 | Poursuite en cours |
| 10-61 | Personnes à proximité, parlez avec prudence |
| 10-70 | Incendie |
| 10-71 | Décrivez la situation |
| 10-72 | Poursuite à pied |
| 10-73 | Renfort demandé |
| 10-74 | Négatif |
| 10-76 | En route vers les lieux |
| 10-78 | Besoin d'assistance |
| 10-80 | Poursuite terminée |
| 10-90 | Braquage en cours (banque) |
| 10-93 | Barrage routier |
| 10-95 | Suspect arrêté, en attente de transport |
| 10-97 | Arrivé à destination (hors intervention) |
| 10-98 | Évasion de prison |
| 10-99 | Agent en détresse, toutes les unités |
`;

const DEFAULT_DOCUMENTS = [
  { title: 'Droits Miranda', body_md: MIRANDA },
  { title: 'Codes radio', body_md: RADIO_CODES },
];

// Le haut de la hiérarchie a tout, sauf les permissions ajoutées depuis (attribuées explicitement).
const DEFAULT_TOP_PERMISSIONS = PERMISSIONS.filter((p) => p !== 'absences.manage' && p !== 'users.rank');

export function seedDefaults(db) {
  const insert = db.prepare('INSERT INTO ranks (name, position, permissions) VALUES (?, ?, ?)');
  db.transaction(() => {
    RANK_NAMES.forEach((name, i) => {
      const position = i + 1;
      insert.run(name, position, JSON.stringify(position >= 12 ? DEFAULT_TOP_PERMISSIONS : []));
    });
    DEFAULT_DOCUMENTS.forEach((doc, i) =>
      createPage(db, { ...doc, min_rank_id: null, sort_order: i, updatedBy: null }));
  })();
}
