import { test, expect } from '@playwright/test';
import fs from 'fs/promises';
import path from 'path';
import {
  E2E_ADMIN_EMAIL,
  E2E_ADMIN_PASSWORD,
  E2E_CATEGORY_NAME,
  E2E_CUSTOMER_EMAIL,
} from '../support/e2e-constants';

test('admin uploads product, customer checks out, email is sent, and order tracking works', async ({ page, request }) => {
  const productName = `E2E Zibara Critical Path ${Date.now()}`;
  const uploadedImageUrl = 'https://res.cloudinary.com/zibara-e2e/image/upload/v1/e2e-product.png';
  const imagePath = path.join(process.cwd(), 'public', 'zibara.png');

  // Admin uploads go straight to Cloudinary with a server signature; both
  // legs are stubbed so the test needs no Cloudinary account.
  await page.route('**/api/upload/sign', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { cloudName: 'zibara-e2e', apiKey: 'e2e', timestamp: Math.floor(Date.now() / 1000), folder: 'zibara/admin', signature: 'e2e' } }),
    });
  });
  await page.route('https://api.cloudinary.com/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ secure_url: uploadedImageUrl, public_id: 'zibara-e2e/e2e-product' }),
    });
  });
  await page.route('**/api/popup', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, popup: { enabled: false } }),
    });
  });

  const providersResponse = await request.get('/api/auth/providers');
  expect(providersResponse.ok()).toBeTruthy();

  await page.goto('/admin/login');
  await page.getByLabel('Email Address', { exact: true }).fill(E2E_ADMIN_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(E2E_ADMIN_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/admin$/, { timeout: 30_000 });

  await page.goto('/admin/products/new');
  await expect(page.getByRole('heading', { name: /add product/i })).toBeVisible();
  await page.getByPlaceholder('e.g., LUMA SHEATH DRESS').fill(productName);
  await page.locator('input[type="number"]').first().fill('125');
  await page.getByLabel('Category', { exact: true }).selectOption({ label: E2E_CATEGORY_NAME });
  await page.getByPlaceholder('Describe your product...').fill('End-to-end test garment for the Zibara checkout path.');
  await page.getByPlaceholder('e.g., 100% Silk Crepe').fill('Test silk crepe');

  await page.locator('input[type="file"]').first().setInputFiles(imagePath);
  await expect(page.getByAltText('Main product image')).toBeVisible();

  await page.getByRole('button', { name: 'M', exact: true }).click();
  await page.getByPlaceholder('e.g., Hand wash cold').fill('Spot clean only.');
  await page.getByRole('button', { name: /create product/i }).click();
  // The list page may compile on first visit in dev, so allow for that.
  await expect(page).toHaveURL(/\/admin\/products$/, { timeout: 30_000 });
  await expect(page.locator('h3').filter({ hasText: productName })).toBeVisible();

  const productsResponse = await page.request.get('/api/admin/products');
  expect(productsResponse.ok()).toBeTruthy();
  const productsPayload = await productsResponse.json();
  const product = productsPayload.data.find((item: { name: string }) => item.name === productName);
  expect(product).toBeTruthy();
  expect(product.images[0]).toBe(uploadedImageUrl);

  await page.goto(`/product/${product._id}`);
  await expect(page.getByRole('heading', { name: productName })).toBeVisible();
  await page.getByRole('button', { name: 'M', exact: true }).click();
  await page.getByRole('button', { name: /add to bag/i }).click();
  await expect(page.getByRole('button', { name: /added to bag/i })).toBeVisible();

  await page.goto('/cart');
  await expect(page.getByText(productName).first()).toBeVisible();
  await page.getByRole('link', { name: /proceed to checkout/i }).click();
  await expect(page).toHaveURL(/\/checkout/);

  await page.locator('input[name="firstName"]').fill('Ada');
  await page.locator('input[name="lastName"]').fill('E2E');
  await page.locator('input[name="email"]').fill(E2E_CUSTOMER_EMAIL);
  await page.locator('input[name="phone"]').fill('+2348000000000');
  await page.locator('input[name="address"]').fill('1 Test Studio Lane');
  const country = page.locator('select[name="country"]');
  await expect(country).toBeEnabled({ timeout: 15_000 });
  await country.selectOption('NG');
  const state = page.locator('select[name="state"]');
  await expect(state.locator('option[value="LA"]')).toHaveCount(1, { timeout: 15_000 });
  await state.selectOption('LA');
  const city = page.locator('select[name="city"]');
  await expect(city.locator('option[value="Lagos"]')).toHaveCount(1, { timeout: 15_000 });
  await city.selectOption('Lagos');
  // The server-side quote must arrive before the order can be placed.
  await expect(page.getByRole('button', { name: /place order/i })).toBeEnabled({ timeout: 20_000 });

  await page.getByRole('button', { name: /place order/i }).click();
  await expect(page).toHaveURL(/\/order-confirmation/, { timeout: 45_000 });
  await expect(page.getByRole('heading', { name: /order confirmed/i })).toBeVisible();
  await expect(page.getByText(productName).first()).toBeVisible();

  const orderLine = await page.getByText(/Order: CRL-/).textContent();
  const orderNumber = orderLine?.match(/CRL-[A-Z0-9-]+/)?.[0];
  expect(orderNumber).toBeTruthy();

  await page.locator('main').getByRole('link', { name: /track order/i }).click();
  await expect(page).toHaveURL(/\/order-tracking/);
  await page.getByRole('button', { name: /track order/i }).click();
  await expect(page.getByText(/Status:/)).toContainText('processing');
  await expect(page.getByText(/Payment:/)).toContainText('paid');
  await expect(page.getByText(productName).first()).toBeVisible();

  const emailArtifact = path.join(process.cwd(), '.test-artifacts', 'emails.jsonl');
  await expect.poll(async () => {
    const contents = await fs.readFile(emailArtifact, 'utf8').catch(() => '');
    return contents.includes(orderNumber as string) && contents.includes(E2E_CUSTOMER_EMAIL);
  }).toBeTruthy();
});
