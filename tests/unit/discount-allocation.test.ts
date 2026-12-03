import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateProportionally } from '../../lib/commerce';

test('fixed coupons allocate proportionally and preserve the exact minor-unit total', () => {
  const allocations = allocateProportionally(10, [60, 40, 0], 2);
  assert.deepEqual(allocations, [6, 4, 0]);
  assert.equal(allocations.reduce((sum, value) => sum + value, 0), 10);
});

test('allocation handles currency rounding without discounting ineligible lines', () => {
  const allocations = allocateProportionally(1, [1, 1, 1, 0], 2);
  assert.deepEqual(allocations, [0.33, 0.34, 0.33, 0]);
  assert.equal(allocations.reduce((sum, value) => sum + value, 0), 1);
});
