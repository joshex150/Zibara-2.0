import test from 'node:test';
import assert from 'node:assert/strict';
import { assertValidProductDiscount } from '../../lib/productValidation';

test('product discounts reject invalid values, prices and schedules', () => {
  assert.throws(() => assertValidProductDiscount(50, { enabled: true, type: 'percentage', value: 101 }), /100/);
  assert.throws(() => assertValidProductDiscount(50, { enabled: true, type: 'fixed', value: 50 }), /below/);
  assert.throws(() => assertValidProductDiscount(50, { enabled: true, type: 'fixed', value: 10, startsAt: '2026-02-02', endsAt: '2026-02-01' }), /after/);
  assert.doesNotThrow(() => assertValidProductDiscount(50, { enabled: true, type: 'percentage', value: 20 }));
});
