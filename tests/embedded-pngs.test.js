'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EMBEDDED_PNGS, pngResponse } = require('../backend/embedded-pngs.js');

const EXPECTED = {
  logoWhite: [129047, 'd8950febf9002dfb472d2f1ea403699ee6f1f878603e06e937bfe88943c96e43'],
  icon192: [13729, 'b1c6961285fecd39dd1495e7024257b2eb5e5aecf22ce494518c2ba7f803d9b8'],
  icon512: [73834, 'aadc70e9142eb3331f5b3874734c5cf2da378d285b1dc0020887f6eddec523a4'],
  iconMaskable512: [48585, 'c5b2865f1a0c78a30512e50da252f02463862f9e4b1920b16d2f0fbaacc02868'],
  appleTouchIcon: [12471, 'c74c51a37a79f19004985975e414fc1ca1b638f1888bae8af68dda87b9694e47'],
};

test('embedded PNGs decode to exact original bytes', () => {
  for (const [key, [size, sha]] of Object.entries(EXPECTED)) {
    const bytes = Buffer.from(EMBEDDED_PNGS[key], 'base64');
    assert.equal(bytes.length, size, key);
    assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], key);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), sha, key);
  }
});

test('pngResponse serves PNG with immutable cache headers', async () => {
  const res = pngResponse(EMBEDDED_PNGS.icon192);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('content-length'), '13729');
  assert.match(res.headers.get('cache-control'), /immutable/);
  const body = Buffer.from(await res.arrayBuffer());
  assert.equal(body.length, 13729);
});
