// Balayage entre les pages : aucun quand on reste sur la même page (lien vers la page courante, formulaire renvoyé
// sur elle) ; sinon de droite à gauche, et de gauche à droite pour un retour en arrière.
// Chargé dans <head> sans defer : l'écouteur doit exister avant le premier affichage de la nouvelle page.
// Sans l'API Navigation (ou sans JavaScript), le balayage garde son sens par défaut, même vers la page courante.
const withoutHash = (url) => url?.split('#')[0];

addEventListener('pagereveal', (event) => {
  const activation = window.navigation?.activation;
  if (!event.viewTransition || !activation?.from) return;
  if (withoutHash(activation.entry.url) === withoutHash(activation.from.url)) {
    event.viewTransition.ready.catch(() => {}); // rejetée par le saut : attendu, pas une erreur
    event.viewTransition.skipTransition();
    return;
  }
  if (activation.navigationType === 'traverse' && activation.entry.index < activation.from.index) {
    event.viewTransition.types.add('back');
  }
});
