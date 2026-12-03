import test from 'node:test';
import assert from 'node:assert/strict';
import { convertFromUSD, formatMoney, getCurrencyDigits, roundMoney } from '../../lib/money';

test('rounds converted USD using the charged currency minor units', () => {
  assert.equal(convertFromUSD(12.345, 1, 2), 12.35);
  assert.equal(convertFromUSD(12.345, 1_500, 0), 18_518);
  assert.equal(roundMoney(10.005, 2), 10.01);
});

test('formats USD, NGN and another configured currency without changing the code', () => {
  assert.match(formatMoney(25.5, 'USD', 2), /\$25\.50/);
  assert.match(formatMoney(38_250, 'NGN', 0), /₦38,250/);
  assert.match(formatMoney(20.4, 'GBP', 2), /£20\.40/);
  assert.equal(getCurrencyDigits('NGN'), 2);
});
