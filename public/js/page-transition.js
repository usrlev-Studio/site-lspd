// Sens du balayage entre les pages : de droite à gauche par défaut, de gauche à droite pour un retour en arrière.
// Chargé dans <head> sans defer : l'écouteur doit exister avant le premier affichage de la nouvelle page.
// Sans l'API Navigation (ou sans JavaScript), le balayage garde son sens par défaut.
addEventListener('pagereveal', (event) => {
  const activation = window.navigation?.activation;
  if (!event.viewTransition || activation?.navigationType !== 'traverse' || !activation.from) return;
  if (activation.entry.index < activation.from.index) event.viewTransition.types.add('back');
});
