import { expect, test, type ConsoleMessage } from '@playwright/test';

/** Fails the test on any console error (brief: no console errors on core screens). */
function watchConsole(page: import('@playwright/test').Page) {
  const errors: string[] = [];
  page.on('console', (m: ConsoleMessage) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

test('home page loads', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Books, stock and till');
  await page.getByRole('link', { name: /sample duka/i }).click();
  await expect(page).toHaveURL(/\/demo$/);
  expect(errors).toEqual([]);
});

test('sample duka books balance', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/demo');
  for (const k of [
    'Trial balance difference',
    'Balance sheet difference',
    'Cash flow difference',
    'Unbalanced entries',
  ]) {
    await expect(page.locator(`[data-check="${k}"] b`)).toHaveText('0 ✓');
  }
  const pl = page.getByRole('region', { name: 'Profit and loss' });
  await expect(pl.getByRole('row', { name: /Net profit/ })).toContainText('10,160');
  const bs = page.getByRole('region', { name: 'Balance sheet' });
  await expect(bs.getByRole('row', { name: /Difference \(should be 0\)/ })).toContainText('0');
  // nothing overflows the viewport sideways on a small phone
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('health endpoint is live and uncached', async ({ request }) => {
  const r = await request.get('/api/health');
  expect(r.ok()).toBe(true);
  expect(r.headers()['cache-control']).toContain('no-store');
  expect((await r.json()).ok).toBe(true);
});
