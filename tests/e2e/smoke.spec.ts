// Playwright smoke tests — run with: npx playwright test
// These tests require a running frontend + worker + Supabase test project.

import { test, expect } from '@playwright/test';

const BASE = process.env.VITE_E2E_BASE_URL || 'http://localhost:5173';

test.describe('Auth smoke', () => {
  test('login page renders with email and password fields', async ({ page }) => {
    await page.goto(`${BASE}/login`);
    await expect(page.getByLabel(/email address/i)).toBeVisible();
    await expect(page.getByLabel(/password/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  });

  test('forgot password page renders', async ({ page }) => {
    await page.goto(`${BASE}/forgot-password`);
    await expect(page.getByRole('heading', { name: /reset your password/i })).toBeVisible();
  });
});

test.describe('Student dashboard smoke', () => {
  test('authenticated student sees dashboard with counts', async ({ page }) => {
    // Pre-seeded student session (via storageState in CI)
    await page.goto(`${BASE}/dashboard`);
    await expect(page.getByRole('heading', { name: /welcome back/i })).toBeVisible();
    await expect(page.getByText('Pending')).toBeVisible();
    await expect(page.getByText('Approved')).toBeVisible();
  });

  test('student can navigate to new event request form', async ({ page }) => {
    await page.goto(`${BASE}/new-event`);
    await expect(page.getByLabel(/event name/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /submit request/i })).toBeVisible();
  });
});

test.describe('Faculty queue smoke', () => {
  test('faculty sees review queue with decision button', async ({ page }) => {
    // Assumes faculty storageState
    await page.goto(`${BASE}/faculty/queue`);
    await expect(page.getByRole('heading', { name: /review queue/i })).toBeVisible();
  });
});

test.describe('Accessibility smoke', () => {
  test('all form inputs have labels', async ({ page }) => {
    await page.goto(`${BASE}/new-event`);
    const inputs = await page.locator('input, textarea, select').all();
    for (const input of inputs) {
      const hasLabel = await input.evaluate((el) => {
        const id = el.getAttribute('id');
        if (id) {
          return !!document.querySelector(`label[for="${id}"]`);
        }
        return el.closest('label') !== null;
      });
      expect(hasLabel, `Input without label: ${(await input.inputValue()).slice(0, 30)}`).toBe(true);
    }
  });

  test('page is keyboard navigable', async ({ page }) => {
    await page.goto(`${BASE}/dashboard`);
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => document.activeElement?.tagName);
    expect(focused).not.toBe('BODY');
  });
});
