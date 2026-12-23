// Aperçu Markdown : le HTML renvoyé par /commandement/apercu est déjà nettoyé côté serveur.
(() => {
  const card = document.getElementById('markdown-form-card');
  const button = document.getElementById('preview-button');
  const output = document.getElementById('preview-output');
  const source = document.getElementById('body_md');
  if (!card || !button || !output || !source) return;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const res = await fetch('/commandement/apercu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-csrf-token': card.dataset.csrf },
        body: new URLSearchParams({ body_md: source.value }),
        credentials: 'same-origin',
      });
      const data = await res.json();
      if (res.ok) output.innerHTML = data.html;
      else output.textContent = data.error || 'Aperçu indisponible.';
    } catch {
      output.textContent = 'Aperçu indisponible.';
    } finally {
      output.hidden = false;
      button.disabled = false;
    }
  });
})();
