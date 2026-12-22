// Encart Actualités de l'accueil : une annonce à la fois. Sans JavaScript, la liste complète reste affichée.
// La fin de la barre de progression (animation CSS, en pause au survol et au focus) fait passer à la suivante ;
// si l'utilisateur limite les animations, il n'y a pas d'animation, donc rotation manuelle seulement.
(() => {
  const box = document.querySelector('.news-box');
  const list = box && box.querySelector('.news-list');
  const items = list ? [...list.children] : [];
  if (items.length < 2) return;

  const foot = box.querySelector('.news-foot');
  const progress = document.createElement('div');
  progress.className = 'news-progress';
  progress.setAttribute('aria-hidden', 'true');
  const bar = document.createElement('span');
  progress.append(bar);
  let current = 0;

  // step > 0 : l'annonce sortante part à gauche, la nouvelle arrive de la droite ; step < 0 : l'inverse.
  function show(step) {
    const leaving = items[current];
    current = (current + step + items.length) % items.length;
    const entering = items[current];
    leaving.classList.remove('is-current');
    leaving.classList.toggle('is-left', step > 0);
    entering.classList.add('is-placing'); // place la nouvelle du bon côté, sans transition
    entering.classList.toggle('is-left', step < 0);
    void entering.offsetWidth;
    entering.classList.remove('is-placing', 'is-left');
    entering.classList.add('is-current');
    bar.classList.remove('is-running');
    void bar.offsetWidth; // relance l'animation depuis le début
    bar.classList.add('is-running');
  }

  function navButton(label, symbol, step) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'news-nav';
    button.setAttribute('aria-label', label);
    button.textContent = symbol;
    button.addEventListener('click', () => show(step));
    return button;
  }

  bar.addEventListener('animationend', () => show(1));
  foot.prepend(navButton('Actualité précédente', '‹', -1), navButton('Actualité suivante', '›', 1));
  box.append(progress);
  box.classList.add('is-rotating');
  items[0].classList.add('is-current');
  bar.classList.add('is-running');
})();
