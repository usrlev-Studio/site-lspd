# Refonte de la page d'accueil

Date : 2026-12-23. Validée sur maquettes (accueil-c-v23 + bloc Rejoindre/Contacts) puis mise en ligne à la demande de l'utilisateur.

## Intention
Une page d'accueil plus courte, plus nette et sans « esprit carte » : un titre fort sur la photo, les actualités tout de suite visibles, le mot du Chief mis en scène, puis l'essentiel pour postuler et joindre le département.

## Ordre de la page
1. Bandeau DEFCON et en-tête : inchangés.
2. Photo du commissariat avec le fondu du site. Titre « Votre sécurité, notre devoir » en Unbounded 800, en minuscules, sur une ligne sur grand écran. Sous-titre « Le site officiel du Los Santos Police Department. ».
3. Bandeau Actualités façon flash info, sur toute la largeur. L'étiquette « Actualités » est sur fond rouge et déborde jusqu'au bord gauche. Une annonce à la fois (news-ticker.js inchangé), flèches, lien « Toutes les actualités », barre de temps. Sans JavaScript, les annonces restent listées.
4. Mot du Chief : portrait 215×269 avec un contour noir de 3 px à gauche ; citation écrite à la main en Caveat (bleu marine, légèrement inclinée) et signature « Harley Ross, Chief of Police ». Le titre « Le mot du Chief » est conservé pour les lecteurs d'écran.
5. Deux colonnes plates séparées par des filets :
   - « Rejoindre le LSPD » (#recrutement) : conditions, 4 étapes numérotées et un bouton rouge vers /actualites ;
   - « Urgences et contacts » (#contact) : 911, 311 et le commissariat de Mission Row ouvert 24 h/24.

## Contraintes
- Les ancres #recrutement et #contact restent, car les liens du menu et de la barre « Urgence : 911 » y mènent.
- Polices auto-hébergées sous licence SIL OFL (public/fonts, avec OFL-unbounded.txt et OFL-caveat.txt) ; aucune ressource externe.
- CSP stricte : ni style ni script en ligne.
- Mobile : tout s'empile, sans défilement horizontal.

## Approches écartées
- Polices étroites (Big Shoulders, Bebas…) et serifs (Cinzel, Garamond…) pour le titre : refusées.
- Bearhug et Sport Break : pas libres pour un site.
- Actualités en trois colonnes ou en carte : refusées au profit du bandeau flash.
- Sections retirées : accès rapides, « Nos missions » et valeurs.
