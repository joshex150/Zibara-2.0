import test from 'node:test';
import assert from 'node:assert/strict';
import { matchProductColor, matchProductSize } from '../../lib/commerce';

test('color matching survives casing, whitespace, and legacy data shapes', () => {
  const colors = [{ name: 'Blush Pink', hex: '#d896b5' }, { name: ' Cream ', hex: '#f5f0e6' }];
  assert.equal(matchProductColor(colors, 'blush pink'), 'Blush Pink');
  assert.equal(matchProductColor(colors, 'Cream'), 'Cream');
  assert.equal(matchProductColor(colors, '#D896B5'), 'Blush Pink');
  assert.equal(matchProductColor(['Rose', 'Sage'], 'rose '), 'Rose');
  assert.equal(matchProductColor(colors, 'Lavender'), null);
  assert.equal(matchProductColor(undefined, 'Rose'), null);
});

test('size matching survives casing and whitespace drift', () => {
  assert.equal(matchProductSize(['S', 'M', 'L'], 'm'), 'M');
  assert.equal(matchProductSize([' XL '], 'xl'), 'XL');
  assert.equal(matchProductSize(['S', 'M'], 'XXL'), null);
  assert.equal(matchProductSize(undefined, 'M'), null);
});
