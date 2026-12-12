import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { addUser, as, freshDb, uuid } from './db';

const OWNER_A = '11111111-1111-4111-8111-111111111111';
const OWNER_B = '22222222-2222-4222-8222-222222222222';
const CASHIER_A = '33333333-3333-4333-8333-333333333333';
const AUDITOR_A = '44444444-4444-4444-8444-444444444444';
const STRANGER = '55555555-5555-4555-8555-555555555555';

let db: PGlite;
let orgA: string;
let orgB: string;

const sale = (org: string, date = '2026-11-20', id = uuid()) => ({
  id,
  sql: `insert into public.transactions (id, org_id, seq, no, type, date, body)
        values ($1, $2, 0, '', 'sale', $3, $4) returning id, no, seq, recorded_by, device_id`,
  params: [
    id,
    org,
    date,
    JSON.stringify({ wh: 'shop', pay: 'cash', lines: [{ item: 'x', qty: 1, price: 17500 }] }),
  ],
});

async function expectError(p: Promise<unknown>, re: RegExp) {
  await expect(p).rejects.toThrow(re);
}

beforeAll(async () => {
  db = await freshDb();
  for (const [id, e] of [
    [OWNER_A, 'a@test'],
    [OWNER_B, 'b@test'],
    [CASHIER_A, 'c@test'],
    [AUDITOR_A, 'd@test'],
    [STRANGER, 'e@test'],
  ] as const)
    await addUser(db, id, e);
  orgA = (
    await as<{ id: string }>(
      db,
      OWNER_A,
      `select public.create_organization('Mama Mboga Shop', 'P051234567X') as id`,
    )
  )[0]!.id;
  orgB = (
    await as<{ id: string }>(db, OWNER_B, `select public.create_organization('Other Duka') as id`)
  )[0]!.id;
  await as(
    db,
    OWNER_A,
    `insert into public.memberships (org_id, user_id, role) values ($1, $2, 'cashier'), ($1, $3, 'read_only')`,
    [orgA, CASHIER_A, AUDITOR_A],
  );
});

describe('organisations and memberships', () => {
  it('makes the creator the owner', async () => {
    const r = await as<{ role: string }>(
      db,
      OWNER_A,
      'select role from public.memberships where org_id = $1 and user_id = $2',
      [orgA, OWNER_A],
    );
    expect(r[0]!.role).toBe('owner');
  });

  it('cannot create an organisation without signing in', async () => {
    await expectError(
      as(db, null, `select public.create_organization('x')`, [], 'anon'),
      /permission denied|Sign in/,
    );
  });

  it('keeps at least one owner', async () => {
    await expectError(
      as(
        db,
        OWNER_A,
        `update public.memberships set role = 'manager' where org_id = $1 and user_id = $2`,
        [orgA, OWNER_A],
      ),
      /LAST_OWNER/,
    );
    await expectError(
      as(db, OWNER_A, `delete from public.memberships where org_id = $1 and user_id = $2`, [
        orgA,
        OWNER_A,
      ]),
      /LAST_OWNER/,
    );
  });

  it('only members.manage can add people', async () => {
    await expectError(
      as(
        db,
        CASHIER_A,
        `insert into public.memberships (org_id, user_id, role) values ($1, $2, 'owner')`,
        [orgA, STRANGER],
      ),
      /row-level security/,
    );
  });
});

describe('cross-tenant isolation (RLS)', () => {
  it('hides other organisations completely', async () => {
    await as(db, OWNER_A, sale(orgA).sql, sale(orgA).params);
    const tables = ['organizations', 'memberships', 'transactions', 'journal_lines', 'audit_log'];
    for (const t of tables) {
      const col = t === 'organizations' ? 'id' : 'org_id';
      const rows = await as(db, OWNER_B, `select * from public.${t} where ${col} = $1`, [orgA]);
      expect(rows, t).toHaveLength(0);
    }
    expect(await as(db, STRANGER, 'select * from public.organizations')).toHaveLength(0);
  });

  it('refuses writes into another organisation', async () => {
    const s = sale(orgA);
    await expectError(as(db, OWNER_B, s.sql, s.params), /row-level security/);
    await expectError(
      as(
        db,
        OWNER_B,
        `insert into public.memberships (org_id, user_id, role) values ($1, $2, 'owner')`,
        [orgA, OWNER_B],
      ),
      /row-level security/,
    );
    const u = await as(
      db,
      OWNER_B,
      `update public.organizations set name = 'hacked' where id = $1 returning id`,
      [orgA],
    );
    expect(u).toHaveLength(0);
    const v = await as(
      db,
      OWNER_B,
      `update public.transactions set voided_at = now() where org_id = $1 returning id`,
      [orgA],
    );
    expect(v).toHaveLength(0);
  });

  it('gives anonymous callers nothing', async () => {
    await expectError(
      as(db, null, 'select * from public.transactions', [], 'anon'),
      /permission denied/,
    );
    await expectError(
      as(db, null, 'select * from public.organizations', [], 'anon'),
      /permission denied/,
    );
  });
});

describe('transactions: numbering, append-only, idempotent', () => {
  it('numbers per organisation with prefixes and no gaps', async () => {
    const a1 = await as<{ no: string; seq: number }>(
      db,
      OWNER_A,
      sale(orgA).sql,
      sale(orgA).params,
    );
    const b1 = await as<{ no: string }>(db, OWNER_B, sale(orgB).sql, sale(orgB).params);
    const id = uuid();
    const exp = await as<{ no: string; seq: number }>(
      db,
      OWNER_A,
      `insert into public.transactions (id, org_id, seq, no, type, date, body) values ($1, $2, 0, '', 'expense', '2026-11-21', $3) returning no, seq`,
      [id, orgA, JSON.stringify({ cat: 'rent', amount: 400000, pay: 'mpesa' })],
    );
    expect(b1[0]!.no).toBe('S0001');
    expect(Number(exp[0]!.seq)).toBe(Number(a1[0]!.seq) + 1);
    expect(exp[0]!.no).toMatch(/^E\d{4}$/);
  });

  it('stamps who and which device, ignoring client values', async () => {
    const s = sale(orgA);
    const r = await as<{ recorded_by: string; device_id: string }>(
      db,
      CASHIER_A,
      s.sql,
      s.params,
      'authenticated',
      'till-2',
    );
    expect(r[0]).toMatchObject({ recorded_by: CASHIER_A, device_id: 'till-2' });
  });

  it('a re-sent entry is skipped and uses no number', async () => {
    const s = sale(orgA);
    await as(db, OWNER_A, s.sql, s.params);
    const before = await as<{ doc_seq: string }>(
      db,
      OWNER_A,
      'select doc_seq from public.organizations where id = $1',
      [orgA],
    );
    const again = await as(db, OWNER_A, s.sql, s.params);
    expect(again).toHaveLength(0);
    const after = await as<{ doc_seq: string }>(
      db,
      OWNER_A,
      'select doc_seq from public.organizations where id = $1',
      [orgA],
    );
    expect(after[0]!.doc_seq).toBe(before[0]!.doc_seq);
    // the same UUID in another organisation is an error, not a silent skip
    await expectError(
      as(db, OWNER_B, s.sql, [s.id, orgB, s.params[2], s.params[3]]),
      /DUPLICATE_ID/,
    );
  });

  it('cannot be edited or deleted, by anyone', async () => {
    const s = sale(orgA);
    await as(db, OWNER_A, s.sql, s.params);
    await expectError(
      as(db, OWNER_A, `update public.transactions set body = '{}' where id = $1`, [s.id]),
      /permission denied/,
    );
    await expectError(
      as(db, OWNER_A, `delete from public.transactions where id = $1`, [s.id]),
      /permission denied/,
    );
    // even the database owner / service role
    await expectError(
      db.query(`update public.transactions set body = '{}' where id = $1`, [s.id]),
      /APPEND_ONLY/,
    );
    await expectError(
      db.query(`delete from public.transactions where id = $1`, [s.id]),
      /APPEND_ONLY/,
    );
  });

  it('voids once, with a reason, and records who voided', async () => {
    const s = sale(orgA);
    await as(db, OWNER_A, s.sql, s.params);
    const r = await as<{ voided_by: string }>(
      db,
      OWNER_A,
      `update public.transactions set voided_at = now(), void_reason = 'Wrong price' where id = $1 returning voided_by`,
      [s.id],
    );
    expect(r[0]!.voided_by).toBe(OWNER_A);
    await expectError(
      as(db, OWNER_A, `update public.transactions set voided_at = now() where id = $1`, [s.id]),
      /ALREADY_VOID/,
    );
    const audit = await as<{ action: string }>(
      db,
      OWNER_A,
      `select action from public.audit_log where entity_id = $1 order by id`,
      [s.id],
    );
    expect(audit.map((a) => a.action)).toEqual(['tx.create', 'tx.void']);
  });

  it('refuses unbalanced or fractional journals', async () => {
    const id = uuid();
    const q = `insert into public.transactions (id, org_id, seq, no, type, date, body) values ($1, $2, 0, '', 'journal', '2026-11-22', $3)`;
    await expectError(
      as(db, OWNER_A, q, [
        id,
        orgA,
        JSON.stringify({
          lines: [
            { acc: '1000', dr: 100, cr: 0 },
            { acc: '3000', dr: 0, cr: 90 },
          ],
        }),
      ]),
      /UNBALANCED/,
    );
    await expectError(
      as(db, OWNER_A, q, [
        uuid(),
        orgA,
        JSON.stringify({
          lines: [
            { acc: '1000', dr: 100.5, cr: 0 },
            { acc: '3000', dr: 0, cr: 100.5 },
          ],
        }),
      ]),
      /UNBALANCED/,
    );
  });
});

describe('permission matrix', () => {
  it('a cashier can sell but not post journals, expenses or void', async () => {
    const s = sale(orgA);
    await expect(as(db, CASHIER_A, s.sql, s.params)).resolves.toHaveLength(1);
    await expectError(
      as(
        db,
        CASHIER_A,
        `insert into public.transactions (id, org_id, seq, no, type, date, body) values ($1, $2, 0, '', 'expense', '2026-11-22', '{}')`,
        [uuid(), orgA],
      ),
      /row-level security/,
    );
    const v = await as(
      db,
      CASHIER_A,
      `update public.transactions set voided_at = now() where id = $1 returning id`,
      [s.id],
    );
    expect(v).toHaveLength(0);
  });

  it('a read-only auditor can read the books and audit log but write nothing', async () => {
    expect(
      (await as(db, AUDITOR_A, 'select * from public.transactions where org_id = $1', [orgA]))
        .length,
    ).toBeGreaterThan(0);
    expect(
      (await as(db, AUDITOR_A, 'select * from public.audit_log where org_id = $1', [orgA])).length,
    ).toBeGreaterThan(0);
    const s = sale(orgA);
    await expectError(as(db, AUDITOR_A, s.sql, s.params), /row-level security/);
  });

  it('the cashier cannot see the audit log', async () => {
    expect(
      await as(db, CASHIER_A, 'select * from public.audit_log where org_id = $1', [orgA]),
    ).toHaveLength(0);
  });
});

describe('period lock (server-side)', () => {
  it('refuses new entries and voids dated in a closed period', async () => {
    const old = sale(orgA, '2026-10-15');
    await as(db, OWNER_A, old.sql, old.params);
    // a cashier cannot close the period (no permission: the update touches no row)
    const c = await as(
      db,
      CASHIER_A,
      `update public.organizations set lock_date = '2026-10-31' where id = $1 returning id`,
      [orgA],
    );
    expect(c).toHaveLength(0);
    await as(
      db,
      OWNER_A,
      `update public.organizations set lock_date = '2026-10-31' where id = $1`,
      [orgA],
    );
    const late = sale(orgA, '2026-10-31');
    await expectError(as(db, OWNER_A, late.sql, late.params), /PERIOD_LOCKED/);
    await expectError(
      as(db, OWNER_A, `update public.transactions set voided_at = now() where id = $1`, [old.id]),
      /PERIOD_LOCKED/,
    );
    const ok = sale(orgA, '2026-11-01');
    await expect(as(db, OWNER_A, ok.sql, ok.params)).resolves.toHaveLength(1);
    const audit = await as<{ action: string }>(
      db,
      OWNER_A,
      `select action from public.audit_log where org_id = $1 and action = 'period.lock'`,
      [orgA],
    );
    expect(audit).toHaveLength(1);
    await as(db, OWNER_A, `update public.organizations set lock_date = null where id = $1`, [orgA]);
  });

  it('document numbers cannot be changed by users', async () => {
    await expectError(
      as(db, OWNER_A, `update public.organizations set doc_seq = 0 where id = $1`, [orgA]),
      /permission denied/,
    );
  });
});

describe('journal projection', () => {
  it('only the server can write it, and every entry must balance', async () => {
    const s = sale(orgA);
    await as(db, OWNER_A, s.sql, s.params);
    await expectError(
      as(
        db,
        OWNER_A,
        `insert into public.journal_lines (org_id, tx_id, line_no, date, account, debit) values ($1, $2, 1, '2026-11-20', '1000', 100)`,
        [orgA, s.id],
      ),
      /permission denied/,
    );
    await expectError(
      db.exec(`begin; insert into public.journal_lines (org_id, tx_id, line_no, date, account, debit, credit) values
        ('${orgA}', '${s.id}', 1, '2026-11-20', '1000', 17500, 0), ('${orgA}', '${s.id}', 2, '2026-11-20', '4000', 0, 17400); commit;`),
      /UNBALANCED/,
    );
    await db.exec('rollback');
    await db.exec(`begin; insert into public.journal_lines (org_id, tx_id, line_no, date, account, debit, credit) values
      ('${orgA}', '${s.id}', 1, '2026-11-20', '1000', 17500, 0), ('${orgA}', '${s.id}', 2, '2026-11-20', '4000', 0, 17500); commit;`);
    expect(
      await as(db, AUDITOR_A, 'select * from public.journal_lines where tx_id = $1', [s.id]),
    ).toHaveLength(2);
    expect(
      await as(db, CASHIER_A, 'select * from public.journal_lines where tx_id = $1', [s.id]),
    ).toHaveLength(0);
  });
});

describe('statutory rates', () => {
  const ins = `insert into public.statutory_rates (code, value, valid_from, valid_to, source_title, source_url, verified_on)
               values ($1, $2, $3, $4, 'Test source', 'https://www.kra.go.ke/', '2026-12-12')`;

  it('are effective-dated with no overlaps, and looked up by date', async () => {
    await db.query(ins, ['TEST_RATE', '14', '2020-01-01', '2020-12-31']);
    await db.query(ins, ['TEST_RATE', '16', '2021-01-01', null]);
    await expectError(
      db.query(ins, ['TEST_RATE', '18', '2025-01-01', null]),
      /statutory_rates_no_overlap/,
    );
    const r = await as<{ a: number; b: number }>(
      db,
      OWNER_A,
      `select public.statutory_rate('TEST_RATE', '2020-06-01') a, public.statutory_rate('TEST_RATE', '2026-11-27') b`,
    );
    expect(r[0]).toEqual({ a: 14, b: 16 });
  });

  it('can only be changed by platform admins, and changes are audited', async () => {
    await expectError(
      as(db, OWNER_A, ins, ['OTHER', '1', '2026-01-01', null]),
      /row-level security/,
    );
    await db.query('insert into public.platform_admins (user_id) values ($1)', [STRANGER]);
    await as(db, STRANGER, ins, ['OTHER', '1', '2026-01-01', null]);
    const a = await db.query<{ action: string }>(
      `select action from public.audit_log where entity = 'statutory_rate' and details->>'code' = 'OTHER'`,
    );
    expect(a.rows.map((x) => x.action)).toEqual(['rate.insert']);
  });
});

describe('audit log', () => {
  it('cannot be changed or deleted, even by the database owner', async () => {
    await expectError(db.query(`delete from public.audit_log`), /APPEND_ONLY/);
    await expectError(db.query(`update public.audit_log set action = 'x'`), /APPEND_ONLY/);
    await expectError(
      as(db, OWNER_A, `delete from public.audit_log where org_id = $1`, [orgA]),
      /permission denied/,
    );
  });

  it('records role changes and settings changes with the device', async () => {
    await as(
      db,
      OWNER_A,
      `update public.memberships set role = 'manager' where org_id = $1 and user_id = $2`,
      [orgA, CASHIER_A],
      'authenticated',
      'phone-7',
    );
    await as(
      db,
      OWNER_A,
      `update public.organizations set name = 'Mama Mboga Shop Ltd' where id = $1`,
      [orgA],
      'authenticated',
      'phone-7',
    );
    const r = await as<{ action: string; device_id: string; details: Record<string, unknown> }>(
      db,
      OWNER_A,
      `select action, device_id, details from public.audit_log where org_id = $1 and action in ('member.role', 'settings.update') order by id`,
      [orgA],
    );
    expect(r.map((x) => [x.action, x.device_id])).toEqual([
      ['member.role', 'phone-7'],
      ['settings.update', 'phone-7'],
    ]);
    expect(r[0]!.details).toEqual({ from: 'cashier', to: 'manager' });
    expect(r[1]!.details).toMatchObject({
      name: { from: 'Mama Mboga Shop', to: 'Mama Mboga Shop Ltd' },
    });
  });
});
