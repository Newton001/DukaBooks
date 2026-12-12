-- Duka Books M2: multi-user, online and offline.
--  * A change cursor (rev) on transactions and master records, so devices pull only what changed.
--  * Master records (products, locations, contacts, employees, recipes...) with version numbers:
--    last write wins, and the writer is told when it overwrote someone else's change.
--  * Per-device document number series for entries made offline (S-T2-0001).
--  * The journal projection, written only by the server's replay (service role).
--  * New permissions for master data, and statutory rates confirmed from official sources.
-- Nothing here changes or deletes existing rows.

create sequence public.sync_rev;
grant usage on sequence public.sync_rev to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Transactions: change cursor and offline numbers
-- ---------------------------------------------------------------------------------------------
alter table public.transactions add column rev bigint not null default nextval('public.sync_rev');
create index transactions_org_rev_idx on public.transactions (org_id, rev);

create table public.devices (
  org_id uuid not null references public.organizations (id) on delete cascade,
  device_id text not null check (char_length(device_id) between 8 and 64),
  code integer not null check (code > 0),
  label text check (char_length(label) <= 60),
  registered_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (org_id, device_id),
  unique (org_id, code)
);

-- Gives a device its number series in an organisation (T1, T2...). Same device, same code.
create or replace function public.register_device(p_org uuid, p_device text, p_label text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_code integer;
begin
  if not public.is_member(p_org) then
    raise exception 'FORBIDDEN: not a member of this organisation' using errcode = '42501';
  end if;
  select code into v_code from public.devices where org_id = p_org and device_id = p_device;
  if found then
    return v_code;
  end if;
  perform 1 from public.organizations where id = p_org for update;
  select coalesce(max(code), 0) + 1 into v_code from public.devices where org_id = p_org;
  insert into public.devices (org_id, device_id, code, label) values (p_org, p_device, v_code, left(p_label, 60));
  perform public.audit(p_org, 'device.register', 'device', p_device, jsonb_build_object('code', v_code, 'label', p_label));
  return v_code;
end;
$$;

create or replace function public.transactions_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_lock date;
  v_seq bigint;
  v_dr numeric;
  v_cr numeric;
  v_existing uuid;
  v_code integer;
  v_offline boolean := false;
begin
  -- Lock the org row: serialises numbering per organisation and reads a consistent lock date.
  select lock_date into v_lock from public.organizations where id = new.org_id for update;
  if not found then
    raise exception 'Organisation not found' using errcode = 'P0002';
  end if;
  -- Idempotent sync: a client re-sending an entry it already synced is skipped without using up a
  -- document number (numbers must have no gaps).
  select org_id into v_existing from public.transactions where id = new.id;
  if found then
    if v_existing = new.org_id then
      return null;
    end if;
    raise exception 'DUPLICATE_ID: % is already used', new.id using errcode = '23505';
  end if;
  if v_lock is not null and new.date <= v_lock then
    raise exception 'PERIOD_LOCKED: % is in a closed period (closed up to %)', new.date, v_lock
      using errcode = 'P0001', hint = 'Open the period under Settings first.';
  end if;
  if new.type = 'journal' then
    select coalesce(sum((l ->> 'dr')::numeric), 0), coalesce(sum((l ->> 'cr')::numeric), 0)
      into v_dr, v_cr from jsonb_array_elements(coalesce(new.body -> 'lines', '[]'::jsonb)) l;
    if v_dr <> v_cr or v_dr <= 0 or v_dr <> trunc(v_dr) or v_cr <> trunc(v_cr) then
      raise exception 'UNBALANCED: journal debits % and credits % must be equal whole cents above 0', v_dr, v_cr
        using errcode = 'P0001';
    end if;
  end if;
  new.device_id := coalesce(new.device_id, public.request_device());
  -- An entry numbered offline keeps its number, if it is in the sending device's own series.
  if coalesce(new.no, '') <> '' then
    select code into v_code from public.devices where org_id = new.org_id and device_id = new.device_id;
    if v_code is null or new.no !~ ('^' || public.doc_prefix(new.type) || '-T' || v_code || '-[0-9]{4,}$') then
      raise exception 'BAD_NUMBER: % is not in this device''s number series', new.no using errcode = 'P0001';
    end if;
    v_offline := true;
  end if;
  -- Every entry takes the next sequence number (ordering, gap-free). Entries numbered online are
  -- numbered from it; offline entries keep their device number.
  update public.organizations set doc_seq = doc_seq + 1 where id = new.org_id returning doc_seq into v_seq;
  new.seq := v_seq;
  if not v_offline then
    new.no := public.doc_prefix(new.type) || lpad(v_seq::text, 4, '0');
  end if;
  new.recorded_at := now();
  new.recorded_by := coalesce(auth.uid(), new.recorded_by);
  new.rev := nextval('public.sync_rev');
  new.voided_at := null;
  new.voided_by := null;
  new.void_reason := null;
  return new;
end;
$$;

-- Voiding moves the entry's change cursor so other devices pick the void up.
create or replace function public.transactions_before_update()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_lock date;
begin
  if old.voided_at is not null then
    raise exception 'ALREADY_VOID: % is already voided', old.no using errcode = 'P0001';
  end if;
  if new.voided_at is null
     or (to_jsonb(new) - array['voided_at', 'voided_by', 'void_reason'])
        is distinct from (to_jsonb(old) - array['voided_at', 'voided_by', 'void_reason']) then
    raise exception 'APPEND_ONLY: entries cannot be changed, only voided' using errcode = 'P0001';
  end if;
  select lock_date into v_lock from public.organizations where id = old.org_id;
  if v_lock is not null and old.date <= v_lock then
    raise exception 'PERIOD_LOCKED: % is in a closed period (closed up to %)', old.date, v_lock
      using errcode = 'P0001', hint = 'Open the period under Settings first.';
  end if;
  new.voided_at := now();
  new.voided_by := auth.uid();
  new.rev := nextval('public.sync_rev');
  return new;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Permissions for master data. The matrix lives here, never in UI code.
-- ---------------------------------------------------------------------------------------------
insert into public.permissions (permission, description) values
  ('items.manage',     'Add and edit products, pack sizes, prices and price lists'),
  ('accounts.manage',  'Edit the chart of accounts, payment accounts and product categories'),
  ('locations.manage', 'Add locations, vans and salesmen'),
  ('contacts.manage',  'Add and edit customers and suppliers, credit limits and terms'),
  ('employees.manage', 'Add and edit employees and their pay'),
  ('notes.write',      'Write notes and reminders');

insert into public.role_permissions (role, permission)
select 'owner'::public.app_role, p from unnest(array[
  'items.manage', 'accounts.manage', 'locations.manage', 'contacts.manage', 'employees.manage', 'notes.write']) p
union all
select 'accountant', p from unnest(array[
  'items.manage', 'accounts.manage', 'locations.manage', 'contacts.manage', 'employees.manage', 'notes.write']) p
union all
select 'manager', p from unnest(array['items.manage', 'locations.manage', 'contacts.manage', 'notes.write']) p
union all
select 'cashier', 'notes.write'
union all
select 'storekeeper', p from unnest(array['items.manage', 'locations.manage', 'notes.write']) p
union all
select 'salesman', 'notes.write';

-- ---------------------------------------------------------------------------------------------
-- Master records
-- ---------------------------------------------------------------------------------------------
create table public.records (
  org_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in (
    'item', 'warehouse', 'account', 'payacc', 'category', 'contact', 'employee', 'bom', 'note', 'quote',
    'shift', 'rep', 'tier')),
  id text not null check (char_length(id) between 1 and 64),
  -- Shape validated by the app (packages/ledger recordSchemas) on write and again on read.
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 200000),
  version integer not null default 1,
  deleted boolean not null default false,
  rev bigint not null default nextval('public.sync_rev'),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) default auth.uid(),
  device_id text,
  primary key (org_id, kind, id)
);
create index records_org_rev_idx on public.records (org_id, rev);

create or replace function public.record_permission(p_kind text)
returns text language sql immutable set search_path = '' as $$
  select case p_kind
    when 'item' then 'items.manage'
    when 'tier' then 'items.manage'
    when 'category' then 'accounts.manage'
    when 'account' then 'accounts.manage'
    when 'payacc' then 'accounts.manage'
    when 'warehouse' then 'locations.manage'
    when 'rep' then 'locations.manage'
    when 'contact' then 'contacts.manage'
    when 'employee' then 'employees.manage'
    when 'bom' then 'production.create'
    when 'note' then 'notes.write'
    when 'quote' then 'sales.create'
    when 'shift' then 'pos.shift'
  end;
$$;

-- Writes one record. Last write wins: when the caller's base version is not the stored one, the
-- write still goes through and the result says so (conflict), with the version it replaced.
create or replace function public.put_record(
  p_org uuid, p_kind text, p_id text, p_data jsonb, p_base_version integer,
  p_deleted boolean default false, p_device text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_old public.records%rowtype;
  v_new public.records%rowtype;
  v_conflict boolean := false;
  v_perm text := public.record_permission(p_kind);
begin
  if v_perm is null then
    raise exception 'INVALID: unknown record kind %', p_kind using errcode = '22023';
  end if;
  if not public.has_perm(p_org, v_perm) then
    raise exception 'FORBIDDEN: % needs the % permission', p_kind, v_perm using errcode = '42501';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'INVALID: record data must be an object' using errcode = '22023';
  end if;
  select * into v_old from public.records where org_id = p_org and kind = p_kind and id = p_id for update;
  if not found then
    insert into public.records (org_id, kind, id, data, deleted, device_id)
    values (p_org, p_kind, p_id, p_data, coalesce(p_deleted, false), coalesce(p_device, public.request_device()))
    returning * into v_new;
    perform public.audit(p_org, 'record.create', p_kind, p_id, jsonb_build_object('name', p_data ->> 'name'));
  else
    v_conflict := p_base_version is distinct from v_old.version;
    update public.records set
      data = p_data, deleted = coalesce(p_deleted, false), version = v_old.version + 1,
      rev = nextval('public.sync_rev'), updated_at = now(), updated_by = auth.uid(),
      device_id = coalesce(p_device, public.request_device())
    where org_id = p_org and kind = p_kind and id = p_id
    returning * into v_new;
    perform public.audit(p_org, case when coalesce(p_deleted, false) and not v_old.deleted then 'record.delete' else 'record.update' end,
      p_kind, p_id, jsonb_build_object('name', coalesce(p_data ->> 'name', v_old.data ->> 'name'), 'conflict', v_conflict,
        'version', v_new.version));
  end if;
  return jsonb_build_object('version', v_new.version, 'rev', v_new.rev, 'conflict', v_conflict,
    'replaced', case when v_conflict then jsonb_build_object('data', v_old.data, 'version', v_old.version,
      'updated_by', v_old.updated_by, 'updated_at', v_old.updated_at) end);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Journal projection: replaced by the server replay (service role only).
-- ---------------------------------------------------------------------------------------------
create or replace function public.replace_journal(p_org uuid, p_full boolean, p_tx uuid[], p_lines jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_n integer;
begin
  if p_full then
    delete from public.journal_lines where org_id = p_org;
  else
    delete from public.journal_lines where org_id = p_org and tx_id = any (coalesce(p_tx, '{}'));
  end if;
  insert into public.journal_lines (org_id, tx_id, line_no, date, account, debit, credit)
  select p_org, (l ->> 'tx')::uuid, (l ->> 'n')::smallint, (l ->> 'date')::date, l ->> 'acc',
         (l ->> 'dr')::bigint, (l ->> 'cr')::bigint
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- RLS and privileges
-- ---------------------------------------------------------------------------------------------
alter table public.devices enable row level security;
alter table public.records enable row level security;

create policy devices_read on public.devices for select to authenticated using (public.is_member(org_id));

-- Salaries are private: employee records are visible only to people who manage pay.
create policy records_read on public.records for select to authenticated using (
  public.is_member(org_id)
  and (kind <> 'employee' or public.has_perm(org_id, 'employees.manage') or public.has_perm(org_id, 'payroll.run')));

revoke all on public.devices, public.records from anon;
revoke insert, update, delete, truncate on public.devices, public.records from authenticated;

revoke execute on function public.register_device(uuid, text, text) from public, anon;
grant execute on function public.register_device(uuid, text, text) to authenticated;
revoke execute on function public.put_record(uuid, text, text, jsonb, integer, boolean, text) from public, anon;
grant execute on function public.put_record(uuid, text, text, jsonb, integer, boolean, text) to authenticated;
revoke execute on function public.replace_journal(uuid, boolean, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.replace_journal(uuid, boolean, uuid[], jsonb) to service_role;

-- ---------------------------------------------------------------------------------------------
-- Statutory rates confirmed on official pages on 2026-12-13 (amounts in cents, rates in percent).
-- Where a page gives no start date, valid_from is the first day of the month the value was
-- confirmed in force; a platform admin can extend it back once the start date is confirmed.
-- NSSF is not seeded: the Act sets the upper earnings limit as a multiple of National Average
-- Earnings and the amount in force could not be confirmed from an official page (see docs/decisions.md).
-- ---------------------------------------------------------------------------------------------
insert into public.statutory_rates (code, value, valid_from, source_title, source_url, verified_on, notes) values
  ('PAYE_BANDS',
   '{"bands": [[2400000, 10], [833300, 25], [46766700, 30], [30000000, 32.5], [null, 35]]}',
   '2023-07-01', 'KRA: Pay As You Earn (PAYE), individual income tax rates (Finance Act 2023)',
   'https://www.kra.go.ke/individual/filing-paying/types-of-taxes/paye', '2026-12-13',
   'Monthly bands: 24,000 at 10%; next 8,333 at 25%; next 467,667 at 30%; next 300,000 at 32.5%; above 800,000 at 35%. Effective 1 July 2023 per the page.'),
  ('PAYE_RELIEF', '{"monthly": 240000}',
   '2026-12-01', 'KRA: Pay As You Earn (PAYE), personal relief',
   'https://www.kra.go.ke/individual/filing-paying/types-of-taxes/paye', '2026-12-13',
   'KSh 2,400 a month (28,800 a year). The page gives no start date.'),
  ('SHIF', '{"rate": 2.75, "min": 30000, "deductible": true}',
   '2026-12-01', 'SHA: Premium rates (Social Health Insurance Fund)',
   'https://www.sha.go.ke/premium-rates', '2026-12-13',
   '2.75% of gross monthly income, minimum KSh 300. Allowable deduction before PAYE per the KRA PAYE page. No start date on the page.'),
  ('HOUSING_LEVY', '{"employee": 1.5, "employer": 1.5, "deductible": true}',
   '2026-12-01', 'KRA: Pay As You Earn (PAYE), Affordable Housing Levy',
   'https://www.kra.go.ke/individual/filing-paying/types-of-taxes/paye', '2026-12-13',
   '1.5% of gross monthly salary each from employee and employer. Allowable deduction before PAYE. No start date on the page.'),
  ('VAT_STD', '{"rate": 16}',
   '2026-12-01', 'KRA: Value Added Tax (VAT)',
   'https://www.kra.go.ke/individual/filing-paying/types-of-taxes/value-added-tax', '2026-12-13',
   'General rate 16%. The page lists no separate reduced rate. No start date on the page.'),
  ('TOT', '{"rate": 1.5, "min_turnover": 100000000, "max_turnover": 2500000000}',
   '2023-07-01', 'KRA: Turnover Tax (TOT)',
   'https://www.kra.go.ke/individual/filing-paying/types-of-taxes/turnover-tax-tot', '2026-12-13',
   '1.5% of gross sales for turnover above KSh 1,000,000 and not above KSh 25,000,000. Effective 1 July 2023 per the page.');
