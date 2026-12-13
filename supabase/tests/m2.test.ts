import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { addUser, as, freshDb, uuid } from './db';

const OWNER = 'bbbbbbbb-0000-4000-8000-000000000001';
const CASHIER = 'bbbbbbbb-0000-4000-8000-000000000002';
const OUTSIDER = 'bbbbbbbb-0000-4000-8000-000000000003';
const ACCOUNTANT = 'bbbbbbbb-0000-4000-8000-000000000004';

let db: PGlite;
let org: string;

const insertTx = (who: string, no: string, device: string, type = 'expense') =>
  as<{ no: string; seq: number; rev: number }>(
    db,
    who,
    `insert into public.transactions (id, org_id, seq, no, type, date, body, device_id)
     values ($1, $2, 0, $3, $4, '2026-12-01', '{"cat":"rent","amount":100,"pay":"cash"}', $5)
     returning no, seq, rev`,
    [uuid(), org, no, type, device],
  );

beforeAll(async () => {
  db = await freshDb();
  await addUser(db, OWNER, 'owner@m2.test');
  await addUser(db, CASHIER, 'cashier@m2.test');
  await addUser(db, OUTSIDER, 'outsider@m2.test');
  await addUser(db, ACCOUNTANT, 'acc@m2.test');
  org = (
    await as<{ id: string }>(db, OWNER, `select public.create_organization('Duka M2') as id`)
  )[0]!.id;
  await db.query(
    `insert into public.memberships (org_id, user_id, role) values ($1, $2, 'cashier'), ($1, $3, 'accountant')`,
    [org, CASHIER, ACCOUNTANT],
  );
});

describe('device number series', () => {
  it('gives each device its own code, the same one every time', async () => {
    const reg = (who: string, d: string) =>
      as<{ c: number }>(db, who, 'select public.register_device($1, $2, $3) c', [
        org,
        d,
        'Till',
      ]).then((r) => r[0]!.c);
    const a = await reg(OWNER, 'device-aaaa-1');
    const b = await reg(CASHIER, 'device-bbbb-2');
    expect([a, b]).toEqual([1, 2]);
    expect(await reg(OWNER, 'device-aaaa-1')).toBe(1);
    await expect(reg(OUTSIDER, 'device-cccc-3')).rejects.toThrow(/FORBIDDEN/);
  });

  it('keeps an offline number in the sending device series and still takes a sequence number', async () => {
    const [online] = await insertTx(OWNER, '', 'device-aaaa-1');
    expect(online!.no).toMatch(/^E\d{4}$/);
    const [offline] = await insertTx(OWNER, 'E-T1-0001', 'device-aaaa-1');
    expect(offline!.no).toBe('E-T1-0001');
    expect(offline!.seq).toBe(online!.seq + 1);
    expect(offline!.rev).toBeGreaterThan(online!.rev);
  });

  it('refuses a number from another device series or the wrong prefix', async () => {
    await expect(insertTx(OWNER, 'E-T2-0001', 'device-aaaa-1')).rejects.toThrow(/BAD_NUMBER/);
    await expect(insertTx(OWNER, 'S-T1-0002', 'device-aaaa-1')).rejects.toThrow(/BAD_NUMBER/);
    await expect(insertTx(OWNER, 'E-T9-0001', 'unregistered-device')).rejects.toThrow(/BAD_NUMBER/);
  });

  it('refuses the same offline number twice', async () => {
    await expect(insertTx(OWNER, 'E-T1-0001', 'device-aaaa-1')).rejects.toThrow(
      /duplicate|unique/i,
    );
  });

  it('moves the change cursor when an entry is voided', async () => {
    const [t] = await insertTx(OWNER, '', 'device-aaaa-1');
    const [v] = await as<{ rev: number }>(
      db,
      OWNER,
      `update public.transactions set voided_at = now(), void_reason = 'test' where no = $1 returning rev`,
      [t!.no],
    );
    expect(Number(v!.rev)).toBeGreaterThan(Number(t!.rev));
  });
});

describe('master records', () => {
  const put = (
    who: string,
    kind: string,
    id: string,
    data: object,
    base: number | null,
    del = false,
  ) =>
    as<{ r: { version: number; conflict: boolean; replaced: { version: number } | null } }>(
      db,
      who,
      'select public.put_record($1, $2, $3, $4, $5, $6) r',
      [org, kind, id, JSON.stringify(data), base, del],
    ).then((r) => r[0]!.r);

  it('creates and versions a record, and reports a conflict when the base version is stale', async () => {
    const a = await put(OWNER, 'item', 'i1', { id: 'i1', name: 'Sugar' }, null);
    expect(a).toMatchObject({ version: 1, conflict: false });
    const b = await put(OWNER, 'item', 'i1', { id: 'i1', name: 'Sugar 1kg' }, 1);
    expect(b).toMatchObject({ version: 2, conflict: false });
    // another device edited from version 1: last write wins, and it is told what it replaced
    const c = await put(ACCOUNTANT, 'item', 'i1', { id: 'i1', name: 'Sugar (white)' }, 1);
    expect(c.version).toBe(3);
    expect(c.conflict).toBe(true);
    expect(c.replaced?.version).toBe(2);
  });

  it('enforces the permission for each kind', async () => {
    await expect(put(CASHIER, 'item', 'i2', { id: 'i2', name: 'Salt' }, null)).rejects.toThrow(
      /FORBIDDEN/,
    );
    await expect(
      put(CASHIER, 'note', 'n1', { id: 'n1', text: 'Call Kamau' }, null),
    ).resolves.toMatchObject({ version: 1 });
    await expect(put(OUTSIDER, 'note', 'n2', { id: 'n2', text: 'x' }, null)).rejects.toThrow(
      /FORBIDDEN/,
    );
    await expect(put(OWNER, 'bogus', 'x', { id: 'x' }, null)).rejects.toThrow(/INVALID/);
  });

  it('cannot be written directly, only through put_record', async () => {
    await expect(
      as(
        db,
        OWNER,
        `insert into public.records (org_id, kind, id, data) values ($1, 'item', 'z', '{}')`,
        [org],
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('hides employee pay from people who do not manage pay', async () => {
    await put(OWNER, 'employee', 'e1', { id: 'e1', name: 'Achieng', gross: 3000000 }, null);
    const seen = (who: string) =>
      as(db, who, `select id from public.records where org_id = $1 and kind = 'employee'`, [org]);
    expect(await seen(OWNER)).toHaveLength(1);
    expect(await seen(ACCOUNTANT)).toHaveLength(1);
    expect(await seen(CASHIER)).toHaveLength(0);
    expect(await seen(OUTSIDER)).toHaveLength(0);
  });

  it('deletes softly and audits every change', async () => {
    const d = await put(OWNER, 'note', 'n1', { id: 'n1', text: 'Call Kamau' }, 1, true);
    expect(d.version).toBe(2);
    const [row] = await as<{ deleted: boolean }>(
      db,
      OWNER,
      `select deleted from public.records where org_id = $1 and kind = 'note' and id = 'n1'`,
      [org],
    );
    expect(row!.deleted).toBe(true);
    const actions = await as<{ action: string }>(
      db,
      OWNER,
      `select action from public.audit_log where org_id = $1 and entity = 'note' order by id`,
      [org],
    );
    expect(actions.map((a) => a.action)).toEqual(['record.create', 'record.delete']);
  });
});

describe('journal projection', () => {
  it('is written only by the service role', async () => {
    await expect(
      as(db, OWNER, `select public.replace_journal($1, true, null, '[]')`, [org]),
    ).rejects.toThrow(/permission denied/);
    const [t] = await as<{ id: string }>(
      db,
      OWNER,
      `select id from public.transactions where org_id = $1 and voided_at is null limit 1`,
      [org],
    );
    const lines = [
      { tx: t!.id, n: 1, date: '2026-12-01', acc: '6000', dr: 100, cr: 0 },
      { tx: t!.id, n: 2, date: '2026-12-01', acc: '1000', dr: 0, cr: 100 },
    ];
    const [r] = await as<{ n: number }>(
      db,
      null,
      `select public.replace_journal($1, true, null, $2) n`,
      [org, JSON.stringify(lines)],
      'service_role',
    );
    expect(r!.n).toBe(2);
  });

  it('refuses unbalanced lines', async () => {
    const [t] = await as<{ id: string }>(
      db,
      OWNER,
      `select id from public.transactions where org_id = $1 limit 1`,
      [org],
    );
    await expect(
      as(
        db,
        null,
        `select public.replace_journal($1, true, null, $2)`,
        [
          org,
          JSON.stringify([{ tx: t!.id, n: 1, date: '2026-12-01', acc: '6000', dr: 100, cr: 0 }]),
        ],
        'service_role',
      ),
    ).rejects.toThrow(/UNBALANCED/);
  });
});

describe('statutory rates', () => {
  it('are seeded with an official source and verification date, and NSSF is left for confirmation', async () => {
    const rows = await as<{ code: string; source_url: string; verified_on: string }>(
      db,
      OWNER,
      'select code, source_url, verified_on::text from public.statutory_rates order by code',
    );
    expect(rows.map((r) => r.code)).toEqual([
      'HOUSING_LEVY',
      'PAYE_BANDS',
      'PAYE_RELIEF',
      'SHIF',
      'TOT',
      'VAT_STD',
    ]);
    for (const r of rows) {
      expect(r.source_url).toMatch(/^https:\/\/www\.(kra|sha)\.go\.ke\//);
      expect(r.verified_on).toBe('2026-12-13');
    }
    const [b] = await as<{ v: { bands: [number | null, number][] } }>(
      db,
      OWNER,
      `select public.statutory_rate('PAYE_BANDS', '2026-12-31') v`,
    );
    expect(b!.v.bands[0]).toEqual([2400000, 10]);
  });
});
