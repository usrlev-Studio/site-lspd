import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../src/content/markdown.js';

test('retire <script>', () => {
  const html = renderMarkdown('Salut <script>alert(1)</script>');
  assert.ok(!/script|alert/.test(html));
});

test('neutralise les liens javascript: (markdown et HTML brut)', () => {
  assert.ok(!/javascript/i.test(renderMarkdown('[x](javascript:alert(1))')));
  assert.ok(!/javascript/i.test(renderMarkdown('<a href="javascript:alert(1)">x</a>')));
  assert.ok(!/href/i.test(renderMarkdown('[x](data:text/html;base64,AAAA)')));
});

test('retire <img onerror> et les attributs style/class/on*', () => {
  const html = renderMarkdown('<img src=x onerror=alert(1)>\n\n<p style="color:red" class="a" onclick="x()">t</p>');
  assert.ok(!/img|onerror|style|class|onclick/.test(html));
  assert.match(html, /<p>t<\/p>/);
});

test('gras et liens https avec rel', () => {
  assert.match(renderMarkdown('**gras**'), /<strong>gras<\/strong>/);
  const html = renderMarkdown('[a](https://exemple.fr/x)');
  assert.match(html, /href="https:\/\/exemple\.fr\/x"/);
  assert.match(html, /rel="noopener noreferrer nofollow"/);
  assert.match(renderMarkdown('[m](mailto:a@b.fr)'), /href="mailto:a@b\.fr"/);
});

test('titres h1 non autorisés, h2 conservé ; tableaux autorisés', () => {
  assert.ok(!/<h1/.test(renderMarkdown('# Titre')));
  assert.match(renderMarkdown('## Titre'), /<h2>Titre<\/h2>/);
  assert.match(renderMarkdown('|a|b|\n|-|-|\n|1|2|'), /<table>/);
});

test('vecteurs d obfuscation : aucun href dangereux', () => {
  const vectors = ['[a](javascript&#58;alert(1))', '[a](&#x6A;avascript:alert(1))', '[a](JaVaScRiPt:alert(1))',
    '<a href="java\tscript:alert(1)">a</a>', '[a](<javascript:alert(1)>)', '[a](//evil.com)', '[a](vbscript:x)',
    '[a](data:text/html,x)', '<a href="//evil.com">a</a>'];
  for (const v of vectors) {
    const html = renderMarkdown(v);
    assert.ok(!/href\s*=\s*"?\s*(?:\/\/|[a-z]*script|data)/i.test(html), `${v} -> ${html}`);
  }
});
