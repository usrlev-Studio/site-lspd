# Espace Commandement — design

## Intention

Trois espaces, chacun pour un public :

- **Espace agent** (`/agent`) : tous les agents, sans permission requise.
- **Commandement** (`/commandement`) : agents dont le grade a au moins une permission (le staff aussi).
- **Administration** (`/admin`) : staff uniquement (rôle admin ou fondateur).

## Partage des outils

| Administration (staff) | Commandement (`canCommand`) |
|---|---|
| Grades et leurs permissions | Comptes (`users.manage`) |
| | Absences : demandes et planning (`absences.manage`) |
| | Annonces (`announcements.manage`) |
| | Documents (`pages.manage`) |
| | DEFCON (`defcon.manage`) |
| | Journal (`audit.view`) |
| | Tuile vers la Hiérarchie pour changer un grade (`users.rank`) |

## Approches envisagées

1. **Retenue** : Administration réduite aux grades et réservée au staff ; tous les outils attribuables passent au Commandement.
2. Toutes les permissions dans le Commandement et une Administration presque vide (rôles staff seuls) : écartée, elle faisait doublon.

## Décisions

- `admin.access` et `ranks.manage` ne sont plus des permissions de grade. La migration 5 les retire des grades existants.
- Les règles d'autorité ne changent pas : un gradé n'agit que sur les grades inférieurs au sien, et seul le fondateur attribue les rôles staff.
- Le staff a toutes les permissions. Il gère donc tous les grades sans contrôle d'autorité dans `/admin/grades`.
- La 2FA est proposée à la connexion à tout compte qui a accès au Commandement.
- L'espace agent garde la page Absences, limitée à ses propres demandes. Le planning et la validation passent au Commandement.

## Conséquence sur le site en ligne (vérifiée le 2026-12-23)

Sécurité Intérieure, Chief of Police et Deputy Chief perdent l'Administration et la gestion des grades. Ils gardent tout le reste via le Commandement. Seul le compte fondateur gère les grades, tant qu'aucun autre compte n'a le rôle staff admin.
