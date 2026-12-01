import { expect, test } from '@playwright/test';

test('standalone preview renders and responds to entity controls', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Interactive preview' })).toBeVisible();
  await expect(page.locator('canvas')).toBeVisible();
  const toggle = page.getByRole('button', { name: /Toggle .*light/i }).first();
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator('canvas')).toBeVisible();
  expect(errors).toEqual([]);
});
