'use strict';
/* PWA: تثبيت الأدمن/المتجر على التليفون كتطبيق.
   بيتحقق من الـ manifests والأيقونات وقواعد أمان الـ service worker
   (ممنوع تخزين API أو صفحات الأدمن — الطلبات والمخزون دايمًا طازة). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { EMBEDDED_PNGS } = require('../backend/embedded-pngs.js');
const EMBEDDED_BY_SRC = {
  '/assets/img/pwa/icon-192.png': 'icon192',
  '/assets/img/pwa/icon-512.png': 'icon512',
  '/assets/img/pwa/icon-maskable-512.png': 'iconMaskable512',
  '/assets/img/pwa/apple-touch-icon.png': 'appleTouchIcon',
};
const pngSize = (src) => {
  const b = Buffer.from(EMBEDDED_PNGS[EMBEDDED_BY_SRC[src]], 'base64');
  assert.equal(b.toString('ascii', 1, 4), 'PNG', src + ' is a PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test('admin manifest: installable, opens admin directly', () => {
  const m = JSON.parse(read('public/admin.webmanifest'));
  assert.equal(m.name, 'Redline Admin');
  assert.equal(m.short_name, 'Redline');
  assert.equal(m.start_url, '/rl-ops-7k2x9/react');
  assert.equal(m.scope, '/');
  assert.equal(m.display, 'standalone');
  assert.equal(m.theme_color, '#000000');
  assert.equal(m.background_color, '#000000');
  const byPurpose = Object.fromEntries(m.icons.map((i) => [i.purpose + ':' + i.sizes, i]));
  assert.ok(byPurpose['any:192x192']);
  assert.ok(byPurpose['any:512x512']);
  assert.ok(byPurpose['maskable:512x512']);
});

test('store manifest: installable, opens storefront', () => {
  const m = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(m.start_url, '/');
  assert.equal(m.display, 'standalone');
  assert.ok(m.icons.length >= 3);
});

test('manifest icons exist at declared sizes + apple touch icon', () => {
  for (const file of ['public/admin.webmanifest', 'public/manifest.webmanifest']) {
    const m = JSON.parse(read(file));
    for (const icon of m.icons) {
      const [w, h] = pngSize(icon.src);
      assert.equal(w + 'x' + h, icon.sizes, icon.src);
    }
  }
  assert.deepEqual(pngSize('/assets/img/pwa/apple-touch-icon.png'), [180, 180]);
});

test('admin route manifest wins over storefront manifest', () => {
  assert.match(read('app/layout.js'), /manifest:\s*'\/manifest\.webmanifest'/);
  assert.match(read('app/rl-ops-7k2x9/react/page.js'), /manifest:\s*'\/admin\.webmanifest'/);
  assert.match(read('app/rl-ops-7k2x9/react/page.js'), /appleWebApp/);
  assert.match(read('app/layout.js'), /apple-touch-icon\.png/);
});

test('service worker never caches API/admin/HTML, offline fallback only', () => {
  const sw = read('public/sw.js');
  assert.match(sw, /\/api\//); // explicit API bypass
  assert.match(sw, /req\.method !== 'GET'/); // orders/saves untouched
  assert.match(sw, /mode === 'navigate'/);
  assert.match(sw, /offline\.html/);
  assert.doesNotMatch(sw, /cache\.put\(req[^)]*navigate/);
  assert.ok(fs.existsSync(path.join(root, 'public/offline.html')));
});
