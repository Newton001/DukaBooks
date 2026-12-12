-- Duka Books core schema (M0)
-- Tenancy, roles and a permission matrix, the append-only transaction log, server-side period lock,
-- the journal projection, an effective-dated statutory rate table, and the audit log.
-- Every table has RLS keyed by org_id. Money is integer cents (bigint).

create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------------------------------------
-- Roles and permissions
-- ---------------------------------------------------------------------------------------------
create type public.app_role as enum (
  'owner', 'accountant', 'manager', 'cashier', 'storekeeper', 'salesman', 'read_only'
);

create table public.permissions (
  permission text primary key,
  description text not null
);

create table public.role_permissions (
  role public.app_role not null,
  permission text not null references public.permissions (permission) on delete cascade,
  primary key (role, permission)
);

insert into public.permissions (permission, description) values
  ('org.delete',        'Delete the organisation'),
  ('members.manage',    'Invite people, change roles, remove people'),
  ('settings.manage',   'Change organisation settings'),
  ('period.lock',       'Close or reopen an accounting period'),
  ('sales.create',      'Record sales and invoices'),
  ('sales.credit',      'Issue credit notes and take back empties'),
  ('receipts.create',   'Record money received from customers'),
  ('purchases.create',  'Record purchases'),
  ('payments.create',   'Pay suppliers, salaries and statutory deductions'),
  ('expenses.create',   'Record expenses'),
  ('stock.move',        'Opening stock, transfers, write-offs and van closing'),
  ('production.create', 'Record production'),
  ('journal.create',    'Post journals and opening balances'),
  ('owner.money',       'Record capital and drawings'),
  ('payroll.run',       'Post payroll'),
  ('pos.shift',         'Open and close till shifts'),
  ('tx.void',           'Void entries'),
  ('reports.view',      'See operational reports (sales, stock)'),
  ('reports.financial', 'See financial statements and the ledger'),
  ('audit.view',        'See the audit log');

-- The matrix. Change it here (new migration), never in UI code.
insert into public.role_permissions (role, permission)
select 'owner'::public.app_role, permission from public.permissions
union all
select 'accountant', p from unnest(array[
  'settings.manage', 'period.lock', 'sales.create', 'sales.credit', 'receipts.create', 'purchases.create',
  'payments.create', 'expenses.create', 'stock.move', 'production.create', 'journal.create', 'owner.money',
  'payroll.run', 'tx.void', 'reports.view', 'reports.financial', 'audit.view']) p
union all
select 'manager', p from unnest(array[
  'sales.create', 'sales.credit', 'receipts.create', 'purchases.create', 'payments.create', 'expenses.create',
  'stock.move', 'production.create', 'pos.shift', 'tx.void', 'reports.view', 'reports.financial', 'audit.view']) p
union all
select 'cashier', p from unnest(array['sales.create', 'receipts.create', 'pos.shift']) p
union all
select 'storekeeper', p from unnest(array['purchases.create', 'stock.move', 'production.create', 'reports.view']) p
union all
select 'salesman', p from unnest(array['sales.create', 'receipts.create']) p
union all
select 'read_only', p from unnest(array['reports.view', 'reports.financial', 'audit.view']) p;

-- ---------------------------------------------------------------------------------------------
-- Organisations and memberships
-- ---------------------------------------------------------------------------------------------
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  kra_pin text check (kra_pin ~ '^[A-Z][0-9]{9}[A-Z]$'),
  country char(2) not null default 'KE',
  currency char(3) not null default 'KES',
  time_zone text not null default 'Africa/Nairobi',
  tax_regime text not null default 'none' check (tax_regime in ('none', 'tot', 'vat')),
  prices_include_vat boolean not null default true,
  -- Period lock: entries dated on or before lock_date are refused (enforced by trigger).
  lock_date date,
  -- Last document sequence number. Changed only by the numbering trigger.
  doc_seq bigint not null default 0,
  settings jsonb not null default '{}'::jsonb,
  version integer not null default 1,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.memberships (
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.app_role not null,
  invited_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index memberships_user_idx on public.memberships (user_id);

create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------
-- Helper functions used by RLS. SECURITY DEFINER with an empty search_path.
-- ---------------------------------------------------------------------------------------------
create or replace function public.is_member(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = auth.uid());
$$;

create or replace function public.has_perm(p_org uuid, p_perm text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    join public.role_permissions rp on rp.role = m.role
    where m.org_id = p_org and m.user_id = auth.uid() and rp.permission = p_perm);
$$;

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid());
$$;

-- Device id sent by the app in the x-device-id header (PostgREST exposes request headers).
create or replace function public.request_device()
returns text language sql stable set search_path = '' as $$
  select nullif(left(coalesce((nullif(current_setting('request.headers', true), '')::jsonb) ->> 'x-device-id', ''), 64), '');
$$;

-- ---------------------------------------------------------------------------------------------
-- Transactions: append-only, client-generated UUIDs, per-org numbering, voided never deleted
-- ---------------------------------------------------------------------------------------------
create table public.transactions (
  id uuid primary key,
  org_id uuid not null references public.organizations (id) on delete restrict,
  seq bigint not null,
  no text not null,
  type text not null check (type in (
    'opening', 'capital', 'drawings', 'purchase', 'sale', 'creditnote', 'openbal', 'vanclose', 'receipt',
    'supplierpay', 'expense', 'transfer', 'adjust', 'journal', 'payroll', 'salarypay', 'remit', 'cashdiff', 'produce')),
  date date not null,
  -- Type-specific fields, money in integer cents. Validated by the app (packages/ledger) before insert.
  body jsonb not null check (jsonb_typeof(body) = 'object'),
  branch_id uuid,
  recorded_by uuid not null default auth.uid() references auth.users (id),
  recorded_at timestamptz not null default now(),
  client_ts timestamptz,
  device_id text,
  voided_at timestamptz,
  voided_by uuid references auth.users (id),
  void_reason text check (char_length(void_reason) <= 200),
  unique (org_id, seq),
  unique (org_id, no)
);
create index transactions_org_date_idx on public.transactions (org_id, date, seq);
create index transactions_org_type_idx on public.transactions (org_id, type, date);

create or replace function public.tx_permission(p_type text)
returns text language sql immutable set search_path = '' as $$
  select case p_type
    when 'sale' then 'sales.create'
    when 'creditnote' then 'sales.credit'
    when 'receipt' then 'receipts.create'
    when 'purchase' then 'purchases.create'
    when 'supplierpay' then 'payments.create'
    when 'salarypay' then 'payments.create'
    when 'remit' then 'payments.create'
    when 'expense' then 'expenses.create'
    when 'opening' then 'stock.move'
    when 'transfer' then 'stock.move'
    when 'adjust' then 'stock.move'
    when 'vanclose' then 'stock.move'
    when 'produce' then 'production.create'
    when 'journal' then 'journal.create'
    when 'openbal' then 'journal.create'
    when 'capital' then 'owner.money'
    when 'drawings' then 'owner.money'
    when 'payroll' then 'payroll.run'
    when 'cashdiff' then 'pos.shift'
  end;
$$;

-- Document prefixes, as in the prototype (packages/ledger/src/posting.ts PREFIX must match).
create or replace function public.doc_prefix(p_type text)
returns text language sql immutable set search_path = '' as $$
  select case p_type
    when 'creditnote' then 'CN' when 'vanclose' then 'V' when 'openbal' then 'OB' when 'sale' then 'S'
    when 'purchase' then 'P' when 'expense' then 'E' when 'receipt' then 'R' when 'supplierpay' then 'SP'
    when 'transfer' then 'T' when 'adjust' then 'A' when 'opening' then 'O' when 'capital' then 'C'
    when 'drawings' then 'D' when 'payroll' then 'PR' when 'salarypay' then 'SA' when 'remit' then 'RM'
    when 'produce' then 'MF' when 'cashdiff' then 'CD' when 'journal' then 'J'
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
  update public.organizations set doc_seq = doc_seq + 1 where id = new.org_id returning doc_seq into v_seq;
  new.seq := v_seq;
  new.no := public.doc_prefix(new.type) || lpad(v_seq::text, 4, '0');
  new.recorded_at := now();
  new.recorded_by := coalesce(auth.uid(), new.recorded_by);
  new.device_id := coalesce(new.device_id, public.request_device());
  new.voided_at := null;
  new.voided_by := null;
  new.void_reason := null;
  return new;
end;
$$;
create trigger transactions_before_insert before insert on public.transactions
  for each row execute function public.transactions_before_insert();

-- Only one change is ever allowed: voiding, once, outside a locked period.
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
  return new;
end;
$$;
create trigger transactions_before_update before update on public.transactions
  for each row execute function public.transactions_before_update();

create or replace function public.forbid_delete()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'APPEND_ONLY: % rows are never deleted', tg_table_name using errcode = 'P0001';
end;
$$;
create trigger transactions_no_delete before delete on public.transactions
  for each row execute function public.forbid_delete();
create trigger transactions_no_truncate before truncate on public.transactions
  for each statement execute function public.forbid_delete();

-- ---------------------------------------------------------------------------------------------
-- Journal: a projection of the transaction log, written by the authoritative server replay
-- (packages/ledger). Rebuilt for an org when a backdated entry changes average costs.
-- ---------------------------------------------------------------------------------------------
create table public.journal_lines (
  org_id uuid not null references public.organizations (id) on delete cascade,
  tx_id uuid not null references public.transactions (id) on delete restrict,
  line_no smallint not null,
  date date not null,
  account text not null,
  debit bigint not null default 0 check (debit >= 0),
  credit bigint not null default 0 check (credit >= 0),
  branch_id uuid,
  primary key (tx_id, line_no),
  check (debit = 0 or credit = 0)
);
create index journal_lines_org_account_date_idx on public.journal_lines (org_id, account, date);

-- Each transaction's lines must balance at commit time.
create or replace function public.journal_balanced()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_tx uuid := coalesce(new.tx_id, old.tx_id);
  v_diff bigint;
begin
  select coalesce(sum(debit - credit), 0) into v_diff from public.journal_lines where tx_id = v_tx;
  if v_diff <> 0 then
    raise exception 'UNBALANCED: journal for transaction % is out by % cents', v_tx, v_diff using errcode = 'P0001';
  end if;
  return null;
end;
$$;
create constraint trigger journal_lines_balanced after insert or update or delete on public.journal_lines
  deferrable initially deferred for each row execute function public.journal_balanced();

-- ---------------------------------------------------------------------------------------------
-- Statutory rates: effective-dated, editable by platform admins, never hard-coded.
-- Every row records its official source and when it was verified.
-- ---------------------------------------------------------------------------------------------
create table public.statutory_rates (
  id uuid primary key default gen_random_uuid(),
  country char(2) not null default 'KE',
  code text not null check (code ~ '^[A-Z][A-Z0-9_]*$'),
  -- A number (e.g. 16 for VAT) or a structure (e.g. PAYE bands), interpreted per code.
  value jsonb not null,
  valid_from date not null,
  valid_to date,
  source_title text not null,
  source_url text not null check (source_url ~ '^https://'),
  verified_on date not null,
  notes text,
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now(),
  check (valid_to is null or valid_to >= valid_from),
  constraint statutory_rates_no_overlap exclude using gist (
    country with =, code with =, daterange(valid_from, valid_to, '[]') with &&)
);

-- The rate in force on a date.
create or replace function public.statutory_rate(p_code text, p_on date, p_country char(2) default 'KE')
returns jsonb language sql stable set search_path = '' as $$
  select r.value from public.statutory_rates r
  where r.country = p_country and r.code = p_code and r.valid_from <= p_on and (r.valid_to is null or r.valid_to >= p_on);
$$;

-- ---------------------------------------------------------------------------------------------
-- Audit log: who, when, what, from which device. Written only by triggers. Never changed.
-- ---------------------------------------------------------------------------------------------
create table public.audit_log (
  id bigint generated always as identity primary key,
  org_id uuid references public.organizations (id) on delete cascade,
  at timestamptz not null default now(),
  actor uuid,
  device_id text,
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb
);
create index audit_log_org_at_idx on public.audit_log (org_id, at desc);

create or replace function public.audit(p_org uuid, p_action text, p_entity text, p_id text, p_details jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log (org_id, actor, device_id, action, entity, entity_id, details)
  values (p_org, auth.uid(), public.request_device(), p_action, p_entity, p_id, coalesce(p_details, '{}'::jsonb));
$$;

create or replace function public.audit_transactions()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.audit(new.org_id, 'tx.create', 'transaction', new.id::text,
      jsonb_build_object('no', new.no, 'type', new.type, 'date', new.date));
  elsif new.voided_at is not null and old.voided_at is null then
    perform public.audit(new.org_id, 'tx.void', 'transaction', new.id::text,
      jsonb_build_object('no', new.no, 'reason', new.void_reason));
  end if;
  return null;
end;
$$;
create trigger transactions_audit after insert or update on public.transactions
  for each row execute function public.audit_transactions();

create or replace function public.audit_memberships()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.audit(new.org_id, 'member.add', 'membership', new.user_id::text, jsonb_build_object('role', new.role));
  elsif tg_op = 'UPDATE' then
    perform public.audit(new.org_id, 'member.role', 'membership', new.user_id::text,
      jsonb_build_object('from', old.role, 'to', new.role));
  elsif exists (select 1 from public.organizations where id = old.org_id) then
    -- skipped when the whole organisation is being deleted (cascade)
    perform public.audit(old.org_id, 'member.remove', 'membership', old.user_id::text, jsonb_build_object('role', old.role));
  end if;
  return null;
end;
$$;
create trigger memberships_audit after insert or update or delete on public.memberships
  for each row execute function public.audit_memberships();

-- Keep at least one owner.
create or replace function public.memberships_keep_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') then
    if not exists (select 1 from public.memberships
                   where org_id = old.org_id and role = 'owner' and user_id <> old.user_id) then
      -- allow when the organisation itself is being deleted (cascade)
      if exists (select 1 from public.organizations where id = old.org_id) then
        raise exception 'LAST_OWNER: an organisation needs at least one owner' using errcode = 'P0001';
      end if;
    end if;
  end if;
  return coalesce(new, old);
end;
$$;
create trigger memberships_keep_owner before update or delete on public.memberships
  for each row execute function public.memberships_keep_owner();

create or replace function public.organizations_before_update()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_changed jsonb;
begin
  if new.lock_date is distinct from old.lock_date and auth.uid() is not null
     and not public.has_perm(new.id, 'period.lock') then
    raise exception 'FORBIDDEN: closing or reopening a period needs the period.lock permission' using errcode = '42501';
  end if;
  if new.doc_seq is distinct from old.doc_seq and auth.uid() is not null and current_user <> 'postgres' then
    -- doc_seq moves only through the numbering trigger (security definer, runs as owner)
    raise exception 'FORBIDDEN: document numbers cannot be changed' using errcode = '42501';
  end if;
  new.updated_at := now();
  if (to_jsonb(new) - array['doc_seq', 'updated_at', 'version']) is distinct from (to_jsonb(old) - array['doc_seq', 'updated_at', 'version']) then
    new.version := old.version + 1;
    select coalesce(jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value)), '{}'::jsonb) into v_changed
    from jsonb_each(to_jsonb(new) - array['doc_seq', 'updated_at', 'version']) n
    join jsonb_each(to_jsonb(old)) o on o.key = n.key
    where n.value is distinct from o.value;
    perform public.audit(new.id, case when new.lock_date is distinct from old.lock_date then 'period.lock' else 'settings.update' end,
      'organization', new.id::text, v_changed);
  end if;
  return new;
end;
$$;
create trigger organizations_before_update before update on public.organizations
  for each row execute function public.organizations_before_update();

create or replace function public.audit_rates()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.audit(null, 'rate.' || lower(tg_op), 'statutory_rate', coalesce(new.id, old.id)::text,
    jsonb_build_object('code', coalesce(new.code, old.code), 'new', to_jsonb(new), 'old', to_jsonb(old)));
  return null;
end;
$$;
create trigger statutory_rates_audit after insert or update or delete on public.statutory_rates
  for each row execute function public.audit_rates();

create trigger audit_log_no_change before update or delete on public.audit_log
  for each row execute function public.forbid_delete();

-- ---------------------------------------------------------------------------------------------
-- Creating an organisation: the caller becomes its owner.
-- ---------------------------------------------------------------------------------------------
create or replace function public.create_organization(p_name text, p_kra_pin text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  insert into public.organizations (name, kra_pin, created_by) values (p_name, p_kra_pin, auth.uid()) returning id into v_id;
  insert into public.memberships (org_id, user_id, role) values (v_id, auth.uid(), 'owner');
  perform public.audit(v_id, 'org.create', 'organization', v_id::text, jsonb_build_object('name', p_name));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------------------------
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.platform_admins enable row level security;
alter table public.transactions enable row level security;
alter table public.journal_lines enable row level security;
alter table public.statutory_rates enable row level security;
alter table public.audit_log enable row level security;

create policy permissions_read on public.permissions for select to authenticated using (true);
create policy role_permissions_read on public.role_permissions for select to authenticated using (true);

create policy organizations_read on public.organizations for select to authenticated using (public.is_member(id));
create policy organizations_update on public.organizations for update to authenticated
  using (public.has_perm(id, 'settings.manage') or public.has_perm(id, 'period.lock'))
  with check (public.has_perm(id, 'settings.manage') or public.has_perm(id, 'period.lock'));

create policy memberships_read on public.memberships for select to authenticated using (public.is_member(org_id));
create policy memberships_insert on public.memberships for insert to authenticated
  with check (public.has_perm(org_id, 'members.manage'));
create policy memberships_update on public.memberships for update to authenticated
  using (public.has_perm(org_id, 'members.manage')) with check (public.has_perm(org_id, 'members.manage'));
create policy memberships_delete on public.memberships for delete to authenticated
  using (public.has_perm(org_id, 'members.manage'));

create policy platform_admins_self on public.platform_admins for select to authenticated using (user_id = auth.uid());

create policy transactions_read on public.transactions for select to authenticated using (public.is_member(org_id));
create policy transactions_insert on public.transactions for insert to authenticated
  with check (public.has_perm(org_id, public.tx_permission(type)) and recorded_by = auth.uid());
create policy transactions_void on public.transactions for update to authenticated
  using (public.has_perm(org_id, 'tx.void')) with check (public.has_perm(org_id, 'tx.void'));

create policy journal_read on public.journal_lines for select to authenticated
  using (public.has_perm(org_id, 'reports.financial'));

create policy rates_read on public.statutory_rates for select to authenticated using (true);
create policy rates_write on public.statutory_rates for all to authenticated
  using (public.is_platform_admin()) with check (public.is_platform_admin());

create policy audit_read on public.audit_log for select to authenticated using (public.has_perm(org_id, 'audit.view'));

-- Column and command privileges on top of RLS.
revoke all on public.organizations from anon;
revoke insert, delete, truncate on public.organizations from authenticated;
revoke update on public.organizations from authenticated;
grant update (name, kra_pin, time_zone, tax_regime, prices_include_vat, lock_date, settings) on public.organizations to authenticated;

revoke all on public.transactions from anon;
revoke update, delete, truncate on public.transactions from authenticated;
grant update (voided_at, void_reason) on public.transactions to authenticated;

revoke all on public.journal_lines from anon;
revoke insert, update, delete, truncate on public.journal_lines from authenticated;

revoke all on public.audit_log from anon;
revoke insert, update, delete, truncate on public.audit_log from authenticated;

revoke all on public.memberships, public.platform_admins, public.statutory_rates, public.permissions, public.role_permissions from anon;
revoke insert, update, delete, truncate on public.platform_admins, public.permissions, public.role_permissions from authenticated;

revoke execute on function public.create_organization(text, text) from public, anon;
grant execute on function public.create_organization(text, text) to authenticated;
revoke execute on function public.audit(uuid, text, text, text, jsonb) from public, anon, authenticated;
