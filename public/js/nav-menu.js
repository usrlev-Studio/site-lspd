// Menu « Mon espace » (<details>) : se referme au clic ailleurs dans la page ou avec Échap.
// Sans JavaScript, il s'ouvre et se ferme toujours par son bouton.
(() => {
  const menu = document.querySelector('.nav-menu');
  if (!menu) return;
  document.addEventListener('click', (event) => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !menu.open) return;
    menu.open = false;
    menu.querySelector('summary').focus();
  });
})();
