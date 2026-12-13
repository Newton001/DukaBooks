/**
 * M2 journeys against the local Supabase stack (CI): sign up → add products → sell (cash and M-Pesa)
 * → view the P&L; and an offline sale that numbers itself from the device's series and syncs on
 * reconnect. Runs on desktop and the 360 px Android viewport. Skipped unless E2E_SUPABASE=1.
 */
import { expect, test, type Page } from '@playwright/test';

const MAIL_API = process.env.E2E_MAIL_API ?? 'http://127.0.0.1:54324';

test.skip(!process.env.E2E_SUPABASE, 'needs the local Supabase stack (E2E_SUPABASE=1)');
test.describe.configure({ mode: 'serial' });

async function confirmationLink(email: string): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const r = await fetch(`${MAIL_API}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const id = ((await r.json()) as { messages?: { ID: string }[] }).messages?.[0]?.ID;
    if (id) {
      const m = (await (await fetch(`${MAIL_API}/api/v1/message/${id}`)).json()) as {
        HTML: string;
      };
      const href = /href="([^"]*token_hash[^"]*)"/.exec(m.HTML)?.[1];
      if (href) return href.replace(/&amp;/g, '&');
    }
    await new Promise((res) => setTimeout(res, 500));
  }
  throw new Error('confirmation email not received for ' + email);
}

const books = (page: Page) => page.getByRole('navigation', { name: 'Modules' });
const open = async (page: Page, name: string) => {
  await books(page).getByRole('link', { name, exact: true }).click();
};
const synced = async (page: Page) => {
  await page.getByTestId('sync-bar').getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByTestId('sync-bar')).toHaveAttribute('data-status', 'idle');
  await expect(page.getByTestId('sync-bar')).not.toContainText('waiting to sync');
};

let email = '';
test.beforeAll(({}, info) => {
  email = `books-${Date.now()}-${info.project.name}@example.com`;
});

test('sign up, add a product, sell for cash and M-Pesa, and see it in the P&L', async ({
  page,
}) => {
  await page.goto('/signup');
  await page.getByLabel('Your name').fill('Achieng Otieno');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill('a-good-password-1');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.goto(await confirmationLink(email));
  await page.getByLabel('Business name').fill('Achieng Duka');
  await page.getByRole('button', { name: 'Create my books' }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome, Achieng Otieno');

  // add a product with opening stock
  await open(page, 'Stock');
  await page.locator('[data-seg="stsub"]', { hasText: 'Add' }).first().click();
  await page.locator('#apn').fill('Unga 2kg');
  await page.locator('#apu').fill('pc');
  await page.locator('#aps').fill('140');
  await page.locator('#apq').fill('10');
  await page.locator('#apc').fill('100');
  await page.getByRole('button', { name: 'Add a product' }).click();
  await expect(page.getByText('Unga 2kg added')).toBeVisible();

  // sell 2 for cash with change, then 1 by M-Pesa
  await open(page, 'POS');
  await page.getByRole('button', { name: 'Add Unga 2kg' }).click();
  await page.getByRole('button', { name: 'Add Unga 2kg' }).click();
  await expect(page.getByTestId('cart-total')).toHaveText('KSh 280');
  await page.getByLabel('Cash received').fill('300');
  await expect(page.getByText('Change KSh 20')).toBeVisible();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await expect(page.getByTestId('receipt-preview')).toContainText(/S\d{4}/);
  await expect(page.getByTestId('receipt-preview')).toContainText('Change 20');
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Add Unga 2kg' }).click();
  await page.locator('[data-seg="pay"]', { hasText: 'M-Pesa' }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  await expect(page.getByTestId('receipt-preview')).toContainText('Paid by M-Pesa');
  await synced(page);

  // the profit and loss shows the sales and their cost
  await open(page, 'Reports');
  await page.getByLabel('Report').selectOption('pl');
  const table = page.getByTestId('report-table');
  await expect(table).toContainText('420');
  await expect(table).toContainText('300');

  // stock went down by the 3 sold
  await open(page, 'POS');
  await expect(page.getByRole('button', { name: 'Add Unga 2kg' })).toBeEnabled();
  await expect(page.getByTestId('pos-items')).toContainText('7 pc here');
});

test('an offline sale gets a device number, then syncs when the connection is back', async ({
  page,
  context,
}) => {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill('a-good-password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/home$/);
  await open(page, 'POS');
  await expect(page.getByTestId('pos-items')).toContainText('7 pc here');

  await context.setOffline(true);
  await page.getByRole('button', { name: 'Add Unga 2kg' }).click();
  await page.getByRole('button', { name: 'Complete sale' }).click();
  const receipt = page.getByTestId('receipt-preview');
  await expect(receipt).toContainText(/S-T\d+-0001/);
  const no = /S-T\d+-0001/.exec((await receipt.textContent()) ?? '')![0];
  await expect(page.getByTestId('sync-bar')).toContainText('waiting to sync');
  await expect(page.getByTestId('pos-items')).toContainText('6 pc here');

  await context.setOffline(false);
  await synced(page);
  await open(page, 'Money');
  await page.locator('[data-seg="msub"]', { hasText: 'Entries' }).click();
  await expect(page.getByTestId('tx-list')).toContainText(no);
});
