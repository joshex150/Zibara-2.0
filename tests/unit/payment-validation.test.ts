import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPaymentMatches } from '../../lib/paymentValidation';

const expected = { reference: 'CRL-TEST-1', total: 15_000, currency: 'NGN', currencyDigits: 0, customerEmail: 'buyer@example.com' };
const transaction = { id: 10, tx_ref: 'CRL-TEST-1', charged_amount: 15_000, currency: 'NGN', customer: { email: 'buyer@example.com' } };

test('accepts an exact gateway transaction snapshot', () => {
  assert.doesNotThrow(() => assertPaymentMatches(transaction, expected));
});

test('rejects reference, amount, currency and customer mismatches', () => {
  assert.throws(() => assertPaymentMatches({ ...transaction, tx_ref: 'OTHER' }, expected), /reference/);
  assert.throws(() => assertPaymentMatches({ ...transaction, charged_amount: 14_999 }, expected), /amount or currency/);
  assert.throws(() => assertPaymentMatches({ ...transaction, currency: 'USD' }, expected), /amount or currency/);
  assert.throws(() => assertPaymentMatches({ ...transaction, customer: { email: 'other@example.com' } }, expected), /customer/);
});

test('compares exact charged minor units', () => {
  const usdExpected = { ...expected, total: 10, currency: 'USD', currencyDigits: 2 };
  const usdTransaction = { ...transaction, charged_amount: 10.009, currency: 'USD' };
  assert.throws(() => assertPaymentMatches(usdTransaction, usdExpected), /amount or currency/);
});

test('accepts charged_amount above amount when gateway fees are passed to the customer', () => {
  assert.doesNotThrow(() => assertPaymentMatches({ ...transaction, amount: 15_000, charged_amount: 15_260 }, expected));
});

test('rejects partial payments where charged_amount is below the quote', () => {
  assert.throws(() => assertPaymentMatches({ ...transaction, amount: 15_000, charged_amount: 14_000 }, expected), /amount or currency/);
});

test('a converted Paystack charge is validated in subunits, not display digits', () => {
  // NGN is displayed with 0 digits, but Paystack quotes it in kobo, so that is
  // the unit the charge is compared in.
  const naira = { reference: 'CRL-TEST-2', total: 68_000, currency: 'NGN', currencyDigits: 2, customerEmail: 'buyer@example.com' };
  const paid = { id: 11, tx_ref: 'CRL-TEST-2', amount: 68_000, charged_amount: 68_000, currency: 'NGN', customer: { email: 'buyer@example.com' } };
  assert.doesNotThrow(() => assertPaymentMatches(paid, naira));
  // The currency the customer merely shopped in is not what was charged.
  assert.throws(() => assertPaymentMatches({ ...paid, currency: 'GBP' }, naira), /amount or currency/);
  // 50 kobo short — invisible at 0 display digits, caught in subunits.
  assert.throws(() => assertPaymentMatches({ ...paid, amount: 67_999.5, charged_amount: 67_999.5 }, naira), /amount or currency/);
});

test('rejects amount mismatches even when charged_amount matches the quote', () => {
  assert.throws(() => assertPaymentMatches({ ...transaction, amount: 14_000, charged_amount: 15_000 }, expected), /amount or currency/);
});
