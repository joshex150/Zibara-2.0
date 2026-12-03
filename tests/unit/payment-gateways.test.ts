import test from 'node:test';
import assert from 'node:assert/strict';
import {
  availableGateways,
  describeGateway,
  gatewayLabel,
  paystackChargeFor,
  paystackSettlementCurrency,
} from '../../lib/paymentGateways';
import { paystackAmounts, paystackReferenceForAttempt } from '../../lib/paystack';

const withKeys = (keys: Record<string, string | undefined>, run: () => void) => {
  const previous = Object.fromEntries(Object.keys(keys).map((name) => [name, process.env[name]]));
  Object.entries(keys).forEach(([name, value]) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  try { run(); } finally {
    Object.entries(previous).forEach(([name, value]) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  }
};

const bothConfigured = { PAYSTACK_SECRET_KEY: 'sk_test_x', FLUTTERWAVE_SECRET_KEY: 'FLWSECK-x' };

test('defaults offer both gateways when configured', () => {
  withKeys(bothConfigured, () => {
    const options = availableGateways({});
    assert.deepEqual(options.map((option) => option.id), ['paystack', 'flutterwave']);
  });
});

test('a gateway with no secret key on the server is never offered', () => {
  withKeys({ ...bothConfigured, PAYSTACK_SECRET_KEY: undefined }, () => {
    const options = availableGateways({});
    assert.deepEqual(options.map((option) => option.id), ['flutterwave']);
    assert.match(describeGateway({}, 'paystack').blockedReason || '', /PAYSTACK_SECRET_KEY/);
  });
});

test('an admin toggle hides a gateway from customers', () => {
  withKeys(bothConfigured, () => {
    const options = availableGateways({ paystackEnabled: false });
    assert.deepEqual(options.map((option) => option.id), ['flutterwave']);
  });
});

test('checkout can be left with no gateway at all', () => {
  withKeys(bothConfigured, () => {
    assert.deepEqual(availableGateways({ paystackEnabled: false, flutterwaveEnabled: false }), []);
  });
});

test('the checkout currency never hides Paystack — it charges its own settlement currency', () => {
  withKeys(bothConfigured, () => {
    const charge = { currency: 'NGN', amount: 68_000, digits: 0 };
    const options = availableGateways({}, { paystackCharge: charge });
    assert.deepEqual(options.map((option) => option.id), ['paystack', 'flutterwave']);
    assert.deepEqual(options[0].charge, charge);
  });
});

test('Paystack is withheld only when its charge cannot be priced', () => {
  withKeys(bothConfigured, () => {
    const options = availableGateways({}, { paystackCharge: null });
    assert.deepEqual(options.map((option) => option.id), ['flutterwave']);
    assert.match(describeGateway({}, 'paystack', { paystackCharge: null }).blockedReason || '', /NGN/);
  });
});

test('settlement currency falls back to NGN unless USD is configured', () => {
  assert.equal(paystackSettlementCurrency(null), 'NGN');
  assert.equal(paystackSettlementCurrency({}), 'NGN');
  assert.equal(paystackSettlementCurrency({ paystackSettlementCurrency: ' usd ' }), 'USD');
  assert.equal(paystackSettlementCurrency({ paystackSettlementCurrency: 'GBP' }), 'NGN');
});

test('a quote already in the settlement currency is charged verbatim', () => {
  const quote = { currency: 'NGN', total: 68_000, currencyDigits: 0, baseTotal: 42.5 };
  assert.deepEqual(paystackChargeFor(quote, { currency: 'ngn', rate: 1_600, digits: 2 }), { currency: 'NGN', amount: 68_000, digits: 0 });
});

test('a quote in another currency is converted from its base USD total', () => {
  const quote = { currency: 'GBP', total: 33.15, currencyDigits: 2, baseTotal: 42.5 };
  assert.deepEqual(paystackChargeFor(quote, { currency: 'NGN', rate: 1_600, digits: 0 }), { currency: 'NGN', amount: 68_000, digits: 0 });
  assert.deepEqual(paystackChargeFor(quote, { currency: 'USD', rate: 1, digits: 2 }), { currency: 'USD', amount: 42.5, digits: 2 });
});

test('retried Paystack payments get a fresh reference so the gateway accepts them', () => {
  assert.equal(paystackReferenceForAttempt('CRL-ABC-123', 1), 'CRL-ABC-123');
  assert.equal(paystackReferenceForAttempt('CRL-ABC-123', 2), 'CRL-ABC-123-R2');
  assert.notEqual(paystackReferenceForAttempt('CRL-ABC-123', 3), paystackReferenceForAttempt('CRL-ABC-123', 2));
});

test('the requested amount is read separately from what the customer was debited', () => {
  // Fees absorbed by the merchant: the two are the same.
  assert.deepEqual(paystackAmounts({ amount: 6_800_000, requested_amount: 6_800_000 }), { requested: 68_000, debited: 68_000 });
  // Fees passed to the customer: Paystack debits 3.9% + ₦100 on top of the
  // ask, and validating the ask against the debit would reject the payment.
  assert.deepEqual(paystackAmounts({ amount: 7_075_200, requested_amount: 6_800_000 }), { requested: 68_000, debited: 70_752 });
  // Older transactions predate requested_amount and only carry `amount`.
  assert.deepEqual(paystackAmounts({ amount: 6_800_000 }), { requested: 68_000, debited: 68_000 });
});

test('gateway labels cover stored payment methods', () => {
  assert.equal(gatewayLabel('paystack'), 'Paystack');
  assert.equal(gatewayLabel('flutterwave'), 'Flutterwave');
  assert.equal(gatewayLabel('test'), 'Test Checkout');
});
