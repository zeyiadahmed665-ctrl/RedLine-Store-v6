const test = require('node:test');
const assert = require('node:assert');
const { recommendSize, normalizeChart } = require('../backend/size-finder');
const jeans = [
  { size: 30, weight: '50 - 57', height: '155 - 170' },
  { size: 32, weight: '58 - 65', height: '160 - 175' },
  { size: 34, weight: '66 - 74', height: '165 - 180' },
  { size: 40, weight: '93 - 101', height: '175 - 195' }
];
const gabardine = jeans.map((r) => ({ ...r, weight: (parseInt(r.weight) - 8) + ' - ' + (parseInt(r.weight.split('-')[1]) - 8) }));
test('height+weight -> size from product chart', () => {
  assert.equal(recommendSize(jeans, 175, 70).size, 34);
  assert.equal(recommendSize(jeans, 185, 97).size, 40);
  assert.equal(recommendSize(jeans, 160, 52).size, 30);
});
test('different product chart gives different size', () => {
  assert.notEqual(recommendSize(gabardine, 175, 62).size, recommendSize(jeans, 175, 62).size);
});
test('invalid input -> null', () => {
  assert.equal(recommendSize(jeans, 0, 70), null);
  assert.equal(recommendSize([], 175, 70), null);
});
test('normalizeChart filters to product sizes', () => {
  assert.deepEqual(normalizeChart(jeans, [32, 34]).map((r) => r.size), [32, 34]);
});
