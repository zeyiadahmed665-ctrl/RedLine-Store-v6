'use strict';
/* Regression: relative asset image paths (assets/img/placeholder.svg)
   resolved under /product/<slug>/ and 404'd on Preview. Stored/legacy
   relative paths must render from site root; defaults must be absolute. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('assetSrc: relative assets paths become root-absolute', async () => {
  const { assetSrc } = await import(pathToFileURL(path.join(root, 'app/lib/text.js')).href);
  assert.equal(assetSrc('assets/img/placeholder.svg'), '/assets/img/placeholder.svg');
  assert.equal(assetSrc('./assets/img/p1.jpg'), '/assets/img/p1.jpg');
  assert.equal(assetSrc('/assets/img/p1.jpg'), '/assets/img/p1.jpg');
  assert.equal(assetSrc('https://example.test/a.jpg'), 'https://example.test/a.jpg');
  assert.equal(assetSrc('/api/media/abc'), '/api/media/abc');
  assert.equal(assetSrc('data:image/png;base64,AA'), 'data:image/png;base64,AA');
  assert.equal(assetSrc(''), '');
  assert.equal(assetSrc(null), '');
});

test('SafeImg normalizes src; no relative asset literals in app/backend/data', () => {
  assert.match(read('app/components/SafeImg.js'), /src=\{assetSrc\(src\)\}/);
  const dirs = ['app', 'backend', 'data'];
  const offenders = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
      const rel = path.join(d, e.name);
      if (e.isDirectory()) walk(rel);
      else if (/\.(js|json)$/.test(e.name) && e.name !== 'embedded-pngs.js') {
        const stripped = read(rel).replace(/['"`]\/assets\/img\//g, '');
        if (/['"`]\.?\/?assets\/img\//.test(stripped)) offenders.push(rel);
      }
    }
  };
  dirs.forEach(walk);
  assert.deepEqual(offenders, []);
  assert.match(read('backend/store.js'), /\['\/assets\/img\/placeholder\.svg'\]/);
});
