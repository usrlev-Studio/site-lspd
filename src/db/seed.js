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

const RADIO_CODES = `## Codes radio

| Code | Signification |
| --- | --- |
| 10-01 | Officier au sol, tous les effectifs réquisitionnés |
| 10-0 | Faites preuve de prudence |
| 10-3 | Arrêtez la transmission |
| 10-4 | Message reçu, affirmatif |
| 10-5 | Négatif |
| 10-6 | Occupé / Pause |
| 10-8 | Prise de service |
| 10-9 | Répétez le dernier message |
| 10-10 | Fin de service |
| 10-12 | Standby, attente de dispatch |
| 10-14 | Prise d'otage |
| 10-15 | Suspect interpellé |
| 10-17 | Faire le plein |
| 10-19 | Retour au poste de police |
| 10-20 | Demande de localisation / Code 2 |
| 10-22 | Ignorez le dernier message |
| 10-23 | Arrivé sur les lieux |
| 10-24 | Demande de renforts |
| 10-25 | Demande de renseignements sur un individu |
| 10-26 | Relâchez l'individu |
| 10-27 | Vérification des permis |
| 10-28 | Vérification de l'immatriculation du véhicule |
| 10-29 | Vérification du casier de l'individu |
| 10-30 | Refus d'obtempérer / délit de fuite |
| 10-31 | Poursuite en cours |
| 10-32 | Suspect armé |
| 10-35 | Coups de feu |
| 10-37 | Véhicule suspect |
| 10-38 | Arrêt d'un véhicule pour contrôle |
| 10-40 | Braquage de supérette / Fleeca |
| 10-41 | Début de patrouille |
| 10-42 | Fin de patrouille |
| 10-46 | Besoin d'un véhicule |
| 10-50 | Accident de la route |
| 10-51 | Besoin d'une dépanneuse |
| 10-52 | Appel d'EMS |
| 10-60 | Vente de drogue |
| 10-76 | En route vers la localisation |
| 10-99 | **URGENT** : toutes les unités demandées |

## Codes de situation

| Code | Signification |
| --- | --- |
| Code 1 | Se rendre sur place sans gyrophare ni sirène |
| Code 2 | Se rendre sur place rapidement, sans sirène |
| Code 3 | Urgence : gyrophares et sirène |
| Code 4 | Situation sous contrôle, plus d'assistance nécessaire |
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
