'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { decideCardAdd } = require('../backend/card-add.js');
const product = (over={}) => ({ slug:'p', colors:[{id:'black',name:'أسود'}], sizes:[40],
  offers:[{qty:1,price:500},{qty:2,price:900}], ...over });
const state = (map) => (c,s) => map[c+'|'+s] || {state:'uncounted',available:null};
test('card add: single sellable combo adds smallest priced offer', () => {
  assert.deepEqual(decideCardAdd(product(), [], state({})),
    {action:'add',nextQty:1,colorId:'black',colorName:'أسود',size:40,qty:1,available:null});
});
test('card add: ambiguous sizes go to product page', () => {
  assert.equal(decideCardAdd(product({sizes:[40,42]}), [], state({})).action,'choose');
});
test('card add: only one in-stock combo is unambiguous', () => {
  const d=decideCardAdd(product({sizes:[40,42]}),[],state({'black|40':{state:'out',available:0},'black|42':{state:'in',available:3}}));
  assert.equal(d.action,'add'); assert.equal(d.size,42);
});
test('card add: stock below smallest offer is not added', () => {
  const d=decideCardAdd(product({offers:[{qty:2,price:900}]}),[],state({'black|40':{state:'in',available:1}}));
  assert.equal(d.action,'choose');
});
test('card add: cart merge must stay priced and within stock', () => {
  const cart=[{slug:'p',color:'black',size:40,qty:2}];
  assert.equal(decideCardAdd(product(),cart,state({'black|40':{state:'in',available:5}})).action,'blocked');
  const ok=decideCardAdd(product(),[{slug:'p',color:'black',size:40,qty:1}],state({'black|40':{state:'in',available:5}}));
  assert.equal(ok.action,'add'); assert.equal(ok.nextQty,2);
});
