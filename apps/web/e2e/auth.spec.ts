/**
 * M1 journeys against a real Supabase Auth (the local stack in CI: `supabase start`).
 * Email goes to the stack's mail catcher; phone codes are fixed for test numbers (supabase/config.jsonc
 * test_otp), so no real email or SMS is sent. Skipped unless E2E_SUPABASE=1.
 */
import { expect, test, type Page } from '@playwright/test';

const MAIL_API = process.env.E2E_MAIL_API ?? 'http://127.0.0.1:54324';

test.skip(!process.env.E2E_SUPABASE, 'needs the local Supabase stack (E2E_SUPABASE=1)');
// One shared database: run these journeys in order (each viewport signs up its own owner).
test.describe.configure({ mode: 'serial' });

async function confirmationLink(email: string): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const r = await fetch(`${MAIL_API}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const list = (await r.json()) as { messages?: { ID: string }[] };
    const id = list.messages?.[0]?.ID;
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

async function phoneSignIn(page: Page, phone: string, next?: string) {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : '/login');
  await page.getByRole('tab', { name: 'Phone' }).click();
  await page.getByLabel('Mobile number').fill(phone);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('Code from the SMS').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

let ownerEmail = '';
let inviteUrl = '';

test.beforeAll(({}, info) => {
  ownerEmail = `owner-${Date.now()}-${info.project.name}@example.com`;
});

test('protected pages send you to sign in, then back', async ({ page }) => {
  await page.goto('/settings/people');
  await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Fpeople/);
});

test('sign up with email, confirm, and set up the business', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Your name').fill('Wanjiru Kamau');
  await page.getByLabel('Email address').fill(ownerEmail);
  await page.getByLabel('Password').fill('a-good-password-1');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Check your email')).toBeVisible();

  await page.goto(await confirmationLink(ownerEmail));
  await expect(page).toHaveURL(/\/onboarding/);
  await expect(page.getByLabel('Your name')).toHaveValue('Wanjiru Kamau');
  await page.getByLabel('Business name').fill('Mama Mboga Shop');
  await page.getByLabel('KRA PIN (optional)').fill('p051234567x');
  await page.getByLabel('How tax works for you').selectOption('tot');
  await page.getByRole('button', { name: 'Create my books' }).click();

  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome, Wanjiru Kamau');
  await expect(page.getByTestId('org-name')).toHaveText('Mama Mboga Shop');
  await expect(page.getByTestId('start-here').getByRole('listitem').first()).toContainText(/done/i);
});

test('the owner invites a cashier by phone', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(ownerEmail);
  await page.getByLabel('Password').fill('a-good-password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/home$/);

  await page.goto('/settings/people');
  await page.getByLabel('Their email or mobile number').fill('0700 000 002');
  await page.locator('#invite-role').selectOption('cashier');
  await page.getByRole('button', { name: 'Make invite link' }).click();
  const box = page.getByTestId('invite-link');
  await expect(box).toBeVisible();
  inviteUrl = (await box.locator('code').textContent())!.trim();
  expect(inviteUrl).toMatch(/\/invite\/[0-9a-f]{64}$/);
  await expect(box.getByRole('link', { name: 'Send on WhatsApp' })).toHaveAttribute(
    'href',
    /^https:\/\/wa\.me\/\?text=/,
  );
  await expect(page.getByText('Waiting to join')).toBeVisible();
});

test('the cashier joins with the link and sees only what a cashier may', async ({ page }) => {
  const path = new URL(inviteUrl).pathname;
  await page.goto(path);
  await expect(page.getByText('Join Mama Mboga Shop as Cashier.')).toBeVisible();
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/login\?next=/);
  await phoneSignIn(page, '0700000002', path);
  await expect(page).toHaveURL(new RegExp(path + '$'));
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByText('Mama Mboga Shop · Cashier')).toBeVisible();
  // a cashier sees the till but not payroll, accounting or business settings
  const books = page.getByRole('navigation', { name: 'Modules' });
  await expect(books.getByRole('link', { name: 'POS' })).toBeVisible();
  for (const m of ['Payroll', 'Accounting', 'Business settings'])
    await expect(books.getByRole('link', { name: m })).toHaveCount(0);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Audit log' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Close a period' })).toHaveCount(0);
  await page.goto('/settings');
  await expect(page.getByLabel('Business name')).toBeDisabled();
  await page.goto('/settings/period');
  await expect(page.getByText('Only the owner or accountant can close a period.')).toBeVisible();
  // the link cannot be used twice
  await page.goto(path);
  await expect(page.getByText('This invite has already been used.')).toBeVisible();
});

test('the owner closes a period, and the audit log shows who did what from which device', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(ownerEmail);
  await page.getByLabel('Password').fill('a-good-password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/home$/);

  await page.goto('/settings/period');
  await page.getByLabel('Close up to and including').fill('2026-10-31');
  await page.getByRole('button', { name: 'Close period' }).click();
  await expect(page.getByTestId('lock-status')).toContainText('closed up to and including');

  await page.goto('/settings/audit');
  for (const a of ['org.create', 'member.invite', 'member.join', 'period.lock'])
    await expect(page.locator(`[data-action="${a}"]`).first()).toBeVisible();
  const lockRow = page.locator('[data-action="period.lock"]').first();
  await expect(lockRow).toContainText('Wanjiru Kamau');
  const device = (await page.context().cookies()).find((c) => c.name === 'duka_device')!.value;
  await expect(lockRow).toContainText(device.slice(0, 8));
});

test('phone sign-in for a new person goes to set-up; Swahili works', async ({ page }) => {
  await page.goto('/sw/login');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ingia');
  await page.getByRole('tab', { name: 'Simu' }).click();
  await page.getByLabel('Nambari ya simu').fill('+254 700 000 001');
  await page.getByRole('button', { name: 'Tuma nambari' }).click();
  await page.getByLabel('Nambari kutoka kwa SMS').fill('000000');
  await page.getByRole('button', { name: 'Ingia' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Nambari si sahihi' })).toBeVisible();
  await page.getByLabel('Nambari kutoka kwa SMS').fill('123456');
  await page.getByRole('button', { name: 'Ingia' }).click();
  await expect(page).toHaveURL(/\/sw\/onboarding$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Weka biashara yako');
});
