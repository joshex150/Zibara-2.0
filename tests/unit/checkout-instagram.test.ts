import test from 'node:test';
import assert from 'node:assert/strict';
import { customerSchema, instagramHandle } from '../../lib/schemas';
import { buildOrderAlertHtml } from '../../lib/email';

const customer = { firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com', phone: '+2348012345678', address: '12 Yarn Street', city: 'Lagos', state: 'Lagos', country: 'Nigeria' };

test('an Instagram name is kept as the bare username, however it was typed', () => {
  for (const typed of ['@ZibaraStudio', 'zibarastudio', '  @zibarastudio ', 'https://www.instagram.com/zibarastudio/', 'instagram.com/ZIBARASTUDIO?igsh=abc123', 'http://instagr.am/zibarastudio']) {
    assert.equal(instagramHandle(typed), 'zibarastudio', typed);
    assert.equal(customerSchema.parse({ ...customer, instagram: typed }).instagram, 'zibarastudio', typed);
  }
});

test('the Instagram box is optional, and nonsense in it is refused with a clear message', () => {
  assert.equal(customerSchema.parse(customer).instagram, undefined);
  assert.equal(customerSchema.parse({ ...customer, instagram: '' }).instagram, undefined);
  assert.equal(customerSchema.parse({ ...customer, instagram: '  @ ' }).instagram, undefined);
  for (const bad of ['ada obi', 'ada..obi', 'ada.', 'a'.repeat(31), '<script>', 'ada-obi']) {
    const result = customerSchema.safeParse({ ...customer, instagram: bad });
    assert.equal(result.success, false, bad);
    assert.match(result.error!.issues[0].message, /Instagram username/);
  }
});

test('the owner alert links to the buyer\'s Instagram when they gave one, and leaves it out when not', () => {
  const order = { orderNumber: 'CRL-3', items: [{ name: 'Top', quantity: 1, price: 5000 }], total: 5000, currency: 'NGN', currencyDigits: 0 };
  const withHandle = buildOrderAlertHtml({ ...order, customer: { ...customer, instagram: 'ada_obi' } });
  assert.match(withHandle.html, /href="https:\/\/www\.instagram\.com\/ada_obi\/"/);
  assert.match(withHandle.html, /@ada_obi/);
  assert.match(withHandle.text, /Instagram: @ada_obi/);
  const without = buildOrderAlertHtml({ ...order, customer });
  assert.doesNotMatch(without.html, /Instagram/);
  assert.doesNotMatch(without.text, /Instagram/);
});
