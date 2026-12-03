/**
 * Independent e2e verification of the shopping cart → checkout → order-confirmation flow.
 *
 * Uses the E2E test-checkout endpoint (bypasses real payment gateways).
 * Drives the real app UI at http://127.0.0.1:3100.
 */
import { test, expect } from '@playwright/test';

const CUSTOMER = {
  firstName: 'Amara',
  lastName: 'Flowtest',
  email: 'flowtest-customer@zibara.test',
  phone: '+2348099990000',
  address: '12 Studio Way',
  city: 'Lagos',
  state: 'Lagos',
  country: 'Nigeria',
};

test.describe('Shopping cart → checkout → order confirmation flow', () => {
  // Suppress the notice/popup so it doesn't block UI interaction
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/popup', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, popup: { enabled: false } }),
      }),
    );
  });

  test('cart page renders correctly when empty', async ({ page }) => {
    // Clear any existing cart state
    await page.goto('/cart');
    await page.evaluate(() => localStorage.removeItem('zibara_cart'));
    await page.reload();

    await expect(page.getByRole('heading', { name: /your bag/i })).toBeVisible();
    await expect(page.getByText(/your bag is empty/i)).toBeVisible();
    await expect(page.getByRole('link', { name: /explore the collection/i })).toBeVisible();
  });

  test('product page → add to bag → appears in cart', async ({ page }) => {
    // Pick a real product from the API
    const productsRes = await page.request.get('/api/products');
    expect(productsRes.ok()).toBeTruthy();
    const { data: products } = await productsRes.json();
    expect(products.length).toBeGreaterThan(0);

    const product = products[0];
    const productId = product._id;

    // Clear cart first
    await page.goto('/cart');
    await page.evaluate(() => localStorage.removeItem('zibara_cart'));

    // Visit product page
    await page.goto(`/product/${productId}`);
    await expect(page.getByRole('heading', { name: product.name })).toBeVisible({ timeout: 10_000 });

    // Select a size if required
    if (product.sizes?.length > 0) {
      const sizeBtn = page.getByRole('button', { name: product.sizes[0], exact: true });
      if (await sizeBtn.isVisible()) {
        await sizeBtn.click();
      }
    }

    // Add to bag
    await page.getByRole('button', { name: /add to bag/i }).click();
    await expect(page.getByRole('button', { name: /added to bag/i })).toBeVisible({ timeout: 5_000 });

    // Navigate to cart
    await page.goto('/cart');
    await expect(page.getByText(product.name).first()).toBeVisible();
    await expect(page.getByText('1 piece')).toBeVisible();
  });

  test('cart quantity controls work correctly', async ({ page }) => {
    const productsRes = await page.request.get('/api/products');
    const { data: products } = await productsRes.json();
    const product = products[0];

    // Seed cart via addInitScript so it's set before React hydrates
    await page.addInitScript(
      ({ p }) => {
        localStorage.setItem(
          'zibara_cart',
          JSON.stringify([
            {
              id: p._id,
              name: p.name,
              price: p.price,
              size: p.sizes?.[0] ?? 'M',
              color: '',
              quantity: 1,
              image: p.images?.[0] ?? '',
            },
          ]),
        );
      },
      { p: product },
    );
    await page.goto('/cart');

    await expect(page.getByText(product.name).first()).toBeVisible({ timeout: 10_000 });

    // Quantity control row: target the inline-flex border container with +/- buttons
    const quantityRow = page.locator('.inline-flex.items-center.border');
    await expect(quantityRow).toBeVisible();

    const plus = quantityRow.getByRole('button').last();
    await plus.click();
    await expect(quantityRow.locator('span')).toHaveText('2', { timeout: 5_000 });

    const minus = quantityRow.getByRole('button').first();
    await minus.click();
    await expect(quantityRow.locator('span')).toHaveText('1', { timeout: 5_000 });
  });

  test('full checkout flow: cart → shipping form → test payment → order confirmation', async ({ page }) => {
    const productsRes = await page.request.get('/api/products');
    const { data: products } = await productsRes.json();
    const product = products.find((p: { price: number }) => p.price > 0) || products[0];

    // Seed cart before page loads so React hydration sees items immediately
    await page.addInitScript(
      ({ p }) => {
        localStorage.setItem(
          'zibara_cart',
          JSON.stringify([
            {
              id: p._id,
              name: p.name,
              price: p.price,
              size: p.sizes?.[0] ?? 'M',
              color: '',
              quantity: 1,
              image: p.images?.[0] ?? '',
            },
          ]),
        );
      },
      { p: product },
    );
    await page.goto('/checkout');

    // Checkout page must load with items
    await expect(page.getByRole('heading', { name: /checkout/i })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(product.name).first()).toBeVisible();

    // Fill shipping form
    await page.locator('input[name="firstName"]').fill(CUSTOMER.firstName);
    await page.locator('input[name="lastName"]').fill(CUSTOMER.lastName);
    await page.locator('input[name="email"]').fill(CUSTOMER.email);
    await page.locator('input[name="phone"]').fill(CUSTOMER.phone);
    await page.locator('input[name="address"]').fill(CUSTOMER.address);
    const country = page.locator('select[name="country"]');
    await expect(country).toBeEnabled({ timeout: 10_000 });
    await country.selectOption('NG');

    const state = page.locator('select[name="state"]');
    await expect(state).toBeEnabled({ timeout: 10_000 });
    await expect(state.locator('option[value="LA"]')).toHaveCount(1);
    await state.selectOption('LA');

    const city = page.locator('select[name="city"]');
    await expect(city).toBeEnabled({ timeout: 10_000 });
    await expect(city.locator('option[value="Lagos"]')).toHaveCount(1);
    await city.selectOption('Lagos');

    // Select E2E test payment method (only visible when NEXT_PUBLIC_E2E_TEST_MODE=1)
    const testOption = page.getByLabel(/e2e test checkout/i);
    await expect(testOption).toBeVisible({ timeout: 5_000 });
    await testOption.check();

    // Submit
    await page.getByRole('button', { name: /place order/i }).click();

    // Should navigate to order confirmation
    await expect(page).toHaveURL(/\/order-confirmation/, { timeout: 30_000 });
    await expect(page.getByRole('heading', { name: /order confirmed/i })).toBeVisible();

    // Confirmation page content checks
    await expect(page.getByText(`Thank you, ${CUSTOMER.firstName}.`)).toBeVisible();
    await expect(page.getByText(product.name).first()).toBeVisible();

    // Order number is shown
    const orderLine = page.locator('text=/Order: CRL-/');
    await expect(orderLine).toBeVisible();
    const orderText = await orderLine.textContent();
    const orderNumber = orderText?.match(/CRL-[\dA-Z-]+/)?.[0];
    expect(orderNumber).toBeTruthy();

    // Shipping address shown in the confirmation's "Shipping To" section
    await expect(page.getByText(CUSTOMER.address)).toBeVisible();
    // city + state appear together as "Lagos, Lagos" in the address block
    await expect(page.getByText(`${CUSTOMER.city}, ${CUSTOMER.state}`)).toBeVisible();

    // Cart should now be cleared in localStorage
    const cartData = await page.evaluate(() => localStorage.getItem('zibara_cart'));
    expect(cartData).toBe('[]');

    // Order tracking link present
    await expect(
      page.locator('main').getByRole('link', { name: /track order/i }),
    ).toBeVisible();

    expect(orderNumber).toBeTruthy();
  });

  test('order tracking API returns the created order', async ({ request }) => {
    // API-level probe of the server-authoritative flow: quote → initialize →
    // (test-mode) settlement → tracking.
    const productsRes = await request.get('/api/products');
    const { data: products } = await productsRes.json();
    const realProduct = (products as any[]).find((p: any) => p.inStock && p.price > 0) || products[0];

    const quoteRes = await request.post('/api/checkout/quote', {
      data: {
        items: [{ id: realProduct._id, quantity: 1, size: realProduct.sizes?.[0] ?? 'M', color: realProduct.colors?.[0]?.name ?? '' }],
        currency: 'USD',
        country: CUSTOMER.country,
        express: false,
      },
    });
    expect(quoteRes.ok()).toBeTruthy();
    const quote = (await quoteRes.json()).data;
    expect(quote.total).toBeGreaterThan(0);

    const initRes = await request.post('/api/checkout/initialize', {
      data: { quoteId: quote.id, customer: { ...CUSTOMER, zipCode: '' } },
    });
    expect(initRes.ok()).toBeTruthy();

    const settleRes = await request.post('/api/test/checkout', { data: { quoteId: quote.id } });
    expect(settleRes.ok()).toBeTruthy();
    const orderNumber = (await settleRes.json()).data.orderNumber;
    expect(orderNumber).toBe(quote.reference);

    const trackRes = await request.post('/api/orders/track', {
      data: { orderNumber, email: CUSTOMER.email },
    });
    expect(trackRes.ok()).toBeTruthy();
    const trackPayload = await trackRes.json();
    expect(trackPayload.success).toBe(true);
    expect(trackPayload.data.orderStatus).toBe('processing');
    expect(trackPayload.data.paymentStatus).toBe('paid');
    expect(trackPayload.data.items[0].name).toBe(realProduct.name);
  });

  test('checkout with empty cart redirects / shows empty state', async ({ page }) => {
    await page.goto('/checkout');
    await page.evaluate(() => localStorage.removeItem('zibara_cart'));
    await page.reload();

    // Should show empty cart state (not the checkout form)
    await expect(page.getByText(/your bag is empty/i)).toBeVisible({ timeout: 5_000 });
    await expect(page.getByRole('button', { name: /start shopping/i })).toBeVisible();
  });

  test('checkout form validation: missing fields shows error', async ({ page }) => {
    const productsRes = await page.request.get('/api/products');
    const { data: products } = await productsRes.json();
    const product = products[0];

    await page.addInitScript(
      ({ p }) => {
        localStorage.setItem(
          'zibara_cart',
          JSON.stringify([
            {
              id: p._id,
              name: p.name,
              price: p.price,
              size: p.sizes?.[0] ?? 'M',
              color: '',
              quantity: 1,
              image: p.images?.[0] ?? '',
            },
          ]),
        );
      },
      { p: product },
    );
    await page.goto('/checkout');
    await expect(page.getByRole('heading', { name: /checkout/i })).toBeVisible({ timeout: 10_000 });

    // Until a delivery country is chosen there is no server quote, so the
    // order cannot be placed at all.
    const placeOrder = page.getByRole('button', { name: /place order/i });
    await expect(placeOrder).toBeDisabled();
    await expect(page.getByText(/select your delivery country/i)).toBeVisible();

    // With a country (and so a quote) but no name, the browser's own
    // validation stops the submit and the page stays put.
    const country = page.locator('select[name="country"]');
    await expect(country).toBeEnabled({ timeout: 15_000 });
    await country.selectOption('NG');
    await expect(placeOrder).toBeEnabled({ timeout: 20_000 });
    await placeOrder.click();
    await expect(page).toHaveURL(/\/checkout/);
    expect(await page.locator('input[name="firstName"]').evaluate((el: HTMLInputElement) => el.validity.valid)).toBe(false);
  });
});
