import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { addUser, as, freshDb } from './db';

const OWNER = 'aaaaaaaa-0000-4000-8000-000000000001';
const INVITEE = 'aaaaaaaa-0000-4000-8000-000000000002';
const PHONE_USER = 'aaaaaaaa-0000-4000-8000-000000000003';
const OTHER = 'aaaaaaaa-0000-4000-8000-000000000004';
const CASHIER = 'aaaaaaaa-0000-4000-8000-000000000005';

let db: PGlite;
let org: string;

const invite = (who: string, role: string, email: string | null, phone: string | null = null) =>
  as<{ t: string }>(db, who, 'select public.create_invitation($1, $2, $3, $4) as t', [
    org,
    role,
    email,
    phone,
  ]).then((r) => r[0]!.t);

beforeAll(async () => {
  db = await freshDb();
  await addUser(db, OWNER, 'owner@test', { meta: { full_name: 'Wanjiru Kamau', locale: 'sw' } });
  await addUser(db, INVITEE, 'Peter@Example.com');
  await addUser(db, PHONE_USER, null, { phone: '254712345678' });
  await addUser(db, OTHER, 'other@example.com');
  await addUser(db, CASHIER, 'cashier@example.com');
  org = (await as<{ id: string }>(db, OWNER, `select public.create_organization('Duka') as id`))[0]!
    .id;
});

describe('profiles', () => {
  it('are created from sign-up details and only visible to their owner', async () => {
    const p = await as<{ full_name: string; locale: string }>(
      db,
      OWNER,
      'select full_name, locale from public.profiles',
    );
    expect(p).toEqual([{ full_name: 'Wanjiru Kamau', locale: 'sw' }]);
    expect(
      await as(db, OTHER, 'select * from public.profiles where user_id = $1', [OWNER]),
    ).toHaveLength(0);
  });
});

describe('permissions and members', () => {
  it('returns the caller permissions for the organisation only', async () => {
    const [own] = await as<{ p: string[] }>(db, OWNER, 'select public.my_permissions($1) p', [org]);
    expect(own!.p).toContain('members.manage');
    const [none] = await as<{ p: string[] }>(db, OTHER, 'select public.my_permissions($1) p', [
      org,
    ]);
    expect(none!.p).toEqual([]);
  });

  it('lists members with names and emails, to members only', async () => {
    const m = await as<{ email: string; full_name: string; role: string }>(
      db,
      OWNER,
      'select * from public.org_members($1)',
      [org],
    );
    expect(m).toMatchObject([{ email: 'owner@test', full_name: 'Wanjiru Kamau', role: 'owner' }]);
    expect(await as(db, OTHER, 'select * from public.org_members($1)', [org])).toHaveLength(0);
  });
});

describe('invitations', () => {
  it('lets the invited email join once, with the invited role', async () => {
    const t = await invite(OWNER, 'manager', 'peter@example.com');
    const [pre] = await as<{ org_name: string; role: string; status: string }>(
      db,
      null,
      'select * from public.invitation_preview($1)',
      [t],
      'anon',
    );
    expect(pre).toMatchObject({ org_name: 'Duka', role: 'manager', status: 'open' });
    // email matching ignores case
    const [r] = await as<{ o: string }>(db, INVITEE, 'select public.accept_invitation($1) o', [t]);
    expect(r!.o).toBe(org);
    const [role] = await as<{ role: string }>(
      db,
      INVITEE,
      'select role from public.memberships where org_id = $1 and user_id = $2',
      [org, INVITEE],
    );
    expect(role!.role).toBe('manager');
    await expect(as(db, INVITEE, 'select public.accept_invitation($1)', [t])).rejects.toThrow(
      /INVITE_USED/,
    );
    const audit = await as<{ action: string }>(
      db,
      OWNER,
      `select action from public.audit_log where org_id = $1 and action like 'member.%' order by id`,
      [org],
    );
    expect(audit.map((a) => a.action)).toEqual([
      'member.add',
      'member.invite',
      'member.add',
      'member.join',
    ]);
  });

  it('refuses someone else using the link', async () => {
    const t = await invite(OWNER, 'cashier', 'cashier@example.com');
    await expect(as(db, OTHER, 'select public.accept_invitation($1)', [t])).rejects.toThrow(
      /INVITE_WRONG_ACCOUNT/,
    );
    await as(db, CASHIER, 'select public.accept_invitation($1)', [t]);
  });

  it('works by Kenyan phone number in any common format', async () => {
    const t = await invite(OWNER, 'salesman', null, '0712 345 678');
    await as(db, PHONE_USER, 'select public.accept_invitation($1)', [t]);
    const [role] = await as<{ role: string }>(
      db,
      PHONE_USER,
      'select role from public.memberships where org_id = $1 and user_id = $2',
      [org, PHONE_USER],
    );
    expect(role!.role).toBe('salesman');
    await expect(invite(OWNER, 'cashier', null, '12345')).rejects.toThrow(/INVALID_PHONE/);
  });

  it('cannot be created without members.manage, nor make owners', async () => {
    await expect(invite(CASHIER, 'manager', 'x@example.com')).rejects.toThrow(/FORBIDDEN/);
    await expect(invite(OTHER, 'manager', 'x@example.com')).rejects.toThrow(/FORBIDDEN/);
    await expect(invite(OWNER, 'owner', 'x@example.com')).rejects.toThrow(/invitations_role_check/);
  });

  it('stops working when revoked or expired', async () => {
    const t1 = await invite(OWNER, 'manager', 'other@example.com');
    await as(
      db,
      OWNER,
      'update public.invitations set revoked_at = now() where org_id = $1 and email = $2',
      [org, 'other@example.com'],
    );
    await expect(as(db, OTHER, 'select public.accept_invitation($1)', [t1])).rejects.toThrow(
      /INVITE_INVALID/,
    );
    const t2 = await invite(OWNER, 'manager', 'other@example.com');
    await db.query(
      `update public.invitations set expires_at = now() - interval '1 minute' where revoked_at is null and email = 'other@example.com'`,
    );
    const [pre] = await as<{ status: string }>(
      db,
      null,
      'select status from public.invitation_preview($1)',
      [t2],
      'anon',
    );
    expect(pre!.status).toBe('expired');
    await expect(as(db, OTHER, 'select public.accept_invitation($1)', [t2])).rejects.toThrow(
      /INVITE_EXPIRED/,
    );
  });

  it('stores only a hash of the token and hides invitations from non-managers', async () => {
    const t = await invite(OWNER, 'manager', 'hash@example.com');
    const rows = await db.query<{ h: string }>(
      `select encode(token_hash, 'hex') h from public.invitations where email = 'hash@example.com'`,
    );
    expect(rows.rows[0]!.h).not.toContain(t);
    expect(await as(db, CASHIER, 'select * from public.invitations')).toHaveLength(0);
    expect((await as(db, OWNER, 'select * from public.invitations')).length).toBeGreaterThan(0);
  });
});
