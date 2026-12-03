import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOrderAlertHtml, buildOrderReceiptHtml } from '../../lib/email';

test('receipt HTML escapes customer and product input while preserving charged currency', () => {
  const receipt = buildOrderReceiptHtml({
    orderNumber: 'CRL-1', customer: { firstName: '<script>alert(1)</script>', lastName: 'Buyer', email: 'buyer@example.com' },
    items: [{ name: '<img src=x onerror=alert(1)>', quantity: 1, price: 10, size: 'M' }],
    total: 10, currency: 'USD', currencyDigits: 2, paymentMethod: 'Flutterwave',
  });
  assert.doesNotMatch(receipt.html, /<script>alert/);
  assert.doesNotMatch(receipt.html, /<img src=x/);
  assert.match(receipt.html, /&lt;script&gt;/);
  assert.match(receipt.text, /\$10\.00 USD/);
});

test('owner alert carries buyer contact and shipping details and escapes input', () => {
  const alert = buildOrderAlertHtml({
    orderNumber: 'CRL-2',
    customer: {
      firstName: 'Ada', lastName: '<b>Obi</b>', email: 'ada@example.com', phone: '+2348012345678',
      address: '12 Yarn Street', city: 'Lagos', state: 'Lagos', country: 'Nigeria',
    },
    items: [{ name: 'Crochet Top', quantity: 2, price: 5000, size: 'M', color: 'Rose' }],
    total: 10000, currency: 'NGN', currencyDigits: 0, express: true, couponCode: 'WELCOME10', paymentMethod: 'Flutterwave',
  });
  assert.match(alert.subject, /New order CRL-2/);
  assert.match(alert.html, /ada@example\.com/);
  assert.match(alert.html, /\+2348012345678/);
  assert.match(alert.html, /12 Yarn Street/);
  assert.match(alert.html, /WELCOME10/);
  assert.doesNotMatch(alert.html, /<b>Obi<\/b>/);
  assert.match(alert.text, /Total Paid: ₦10,000 NGN|Total Paid: 10,000 NGN/);
});
