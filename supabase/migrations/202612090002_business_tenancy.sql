-- Business tenancy for the existing source-compatible JSON books.
-- Apply as one transaction. No document JSON or existing revision is rewritten.
begin;

-- Serialize provisioning with concurrent signups during the initial backfill.
lock table auth.users in share row exclusive mode;
lock table public.duka_books in access exclusive mode;

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 160),
  created_at timestamptz not null default now(),
  owner_id uuid not null references auth.users(id) on delete restrict
);
create index businesses_owner_id_idx on public.businesses(owner_id);

create table public.memberships (
  user_id uuid not null references auth.users(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  role text not null check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (user_id, business_id)
);
create index memberships_business_id_idx on public.memberships(business_id, user_id);

create table public.business_invitations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  contact text not null check (length(btrim(contact)) between 3 and 320),
  kind text not null check (kind in ('email', 'phone')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  accepted_by uuid references auth.users(id) on delete set null,
  claimed_by uuid references auth.users(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'requested', 'accepted', 'revoked')),
  check (expires_at > created_at and expires_at <= created_at + interval '30 days')
);
create index business_invitations_business_id_idx on public.business_invitations(business_id);
create index business_invitations_claimed_by_idx on public.business_invitations(claimed_by) where claimed_by is not null;
create index business_invitations_accepted_by_idx on public.business_invitations(accepted_by) where accepted_by is not null;

alter table public.businesses enable row level security;
alter table public.memberships enable row level security;
alter table public.business_invitations enable row level security;

-- Definer helpers avoid recursive membership policies. They reveal only whether
-- the authenticated caller has the requested permission, never another user's role.
create function public.is_member(bid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m where m.business_id = bid and m.user_id = auth.uid());
$$;
create function public.is_owner(bid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m where m.business_id = bid and m.user_id = auth.uid() and m.role = 'owner');
$$;
revoke all on function public.is_member(uuid), public.is_owner(uuid) from public, anon;
grant execute on function public.is_member(uuid), public.is_owner(uuid) to authenticated;

-- Existing books get distinct businesses even when their display names coincide.
-- owner_id is still unique at this point, making this backfill unambiguous.
insert into public.businesses (owner_id, name)
select owner_id, coalesce(nullif(left(btrim(document->>'shop'), 160), ''), 'My business')
from public.duka_books;

alter table public.duka_books add column business_id uuid;
-- The old revision trigger rejects *all* updates not incrementing revision.
-- Suspend only that trigger inside this locked transaction for metadata backfill.
drop trigger duka_revision on public.duka_books;
update public.duka_books d set business_id = b.id
from public.businesses b where b.owner_id = d.owner_id;
alter table public.duka_books add constraint duka_books_business_id_fkey
  foreign key (business_id) references public.businesses(id) on delete cascade not valid;
alter table public.duka_books validate constraint duka_books_business_id_fkey;
alter table public.duka_books alter column business_id set not null;
alter table public.duka_books drop constraint duka_books_pkey;
alter table public.duka_books add primary key (business_id);
alter table public.duka_books drop constraint duka_books_owner_id_fkey;
alter table public.duka_books add constraint duka_books_owner_id_fkey
  foreign key (owner_id) references auth.users(id) on delete restrict;
create index duka_books_owner_id_idx on public.duka_books(owner_id);

-- Auth users without a legacy book receive a default empty business too.
insert into public.businesses (owner_id, name)
select u.id, 'My business' from auth.users u
where not exists (select 1 from public.businesses b where b.owner_id = u.id);
insert into public.memberships(user_id, business_id, role)
select owner_id, id, 'owner' from public.businesses;

create or replace function public.duka_revision_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.owner_id is distinct from old.owner_id
     or new.business_id is distinct from old.business_id
     or new.revision <> old.revision + 1 then
    raise exception 'Invalid book revision' using errcode = '23514';
  end if;
  new.updated_at = now();
  return new;
end;
$$;
create trigger duka_revision before update on public.duka_books
for each row execute function public.duka_revision_guard();
revoke all on function public.duka_revision_guard() from public, anon, authenticated;

-- Ensure the historical owner field cannot be forged when lazily creating books.
create function public.duka_book_owner_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.businesses b where b.id = new.business_id and b.owner_id = new.owner_id) then
    raise exception 'Invalid business owner' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger duka_book_owner before insert on public.duka_books
for each row execute function public.duka_book_owner_guard();
revoke all on function public.duka_book_owner_guard() from public, anon, authenticated;

drop policy owner_read on public.duka_books;
drop policy owner_create on public.duka_books;
drop policy owner_update on public.duka_books;
create policy business_book_read on public.duka_books for select to authenticated using (public.is_owner(business_id));
create policy business_book_create on public.duka_books for insert to authenticated with check (public.is_owner(business_id) and revision = 1);
create policy business_book_update on public.duka_books for update to authenticated using (public.is_owner(business_id)) with check (public.is_owner(business_id));
create policy business_book_delete on public.duka_books for delete to authenticated using (public.is_owner(business_id));
create policy business_member_read on public.businesses for select to authenticated using (public.is_member(id));
create policy business_owner_rename on public.businesses for update to authenticated using (public.is_owner(id)) with check (public.is_owner(id));
create policy membership_read on public.memberships for select to authenticated using (user_id = (select auth.uid()) or public.is_owner(business_id));
create policy invitation_owner_read on public.business_invitations for select to authenticated using (public.is_owner(business_id));
create policy invitation_owner_create on public.business_invitations for insert to authenticated with check (
  public.is_owner(business_id) and status = 'pending' and accepted_by is null and claimed_by is null
);
-- Owners can revoke but cannot use table updates to manufacture accepted claims.
create policy invitation_owner_revoke on public.business_invitations for update to authenticated
using (public.is_owner(business_id)) with check (public.is_owner(business_id) and status = 'revoked');

revoke all on public.businesses, public.memberships, public.business_invitations, public.duka_books from public, anon, authenticated;
grant select on public.businesses, public.memberships, public.business_invitations to authenticated;
grant update(name) on public.businesses to authenticated;
grant insert(business_id, token_hash, contact, kind, expires_at) on public.business_invitations to authenticated;
grant update(status) on public.business_invitations to authenticated;
grant select, insert, update, delete on public.duka_books to authenticated;
grant all on public.businesses, public.memberships, public.business_invitations, public.duka_books to service_role;

create function public.create_business(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 160 then
    raise exception 'Business name must be 1 to 160 characters' using errcode = '22023';
  end if;
  insert into public.businesses(name, owner_id) values (btrim(p_name), v_user) returning id into v_id;
  insert into public.memberships(user_id, business_id, role) values (v_user, v_id, 'owner');
  return v_id;
end;
$$;

create function public.manage_member(p_business uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid;
begin
  -- All permission-changing paths serialize on the business row. Recheck after
  -- acquiring the lock so a concurrently removed owner cannot retain authority.
  select owner_id into v_owner from public.businesses where id = p_business for update;
  if not public.is_owner(p_business) then raise exception 'Owner access required' using errcode = '42501'; end if;
  if p_role is null or p_role not in ('owner', 'staff', 'remove') then raise exception 'Invalid role' using errcode = '22023'; end if;
  if p_user = v_owner then raise exception 'The primary owner cannot be changed or removed' using errcode = '42501'; end if;
  if not exists (select 1 from public.memberships where business_id = p_business and user_id = p_user) then
    raise exception 'Membership not found' using errcode = '22023';
  end if;
  if p_role = 'remove' then
    delete from public.memberships where business_id = p_business and user_id = p_user;
  else
    update public.memberships set role = p_role where business_id = p_business and user_id = p_user;
  end if;
end;
$$;

create function public.accept_business_invite(p_token_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_inv public.business_invitations%rowtype; v_user uuid := auth.uid(); v_email text; v_confirmed timestamptz;
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_inv from public.business_invitations where token_hash = p_token_hash for update;
  if not found or v_inv.expires_at <= now() or v_inv.status not in ('pending', 'requested') then
    raise exception 'Invitation is unavailable or expired' using errcode = '22023';
  end if;
  if v_inv.kind = 'email' then
    select email, email_confirmed_at into v_email, v_confirmed from auth.users where id = v_user;
    if v_confirmed is null or lower(btrim(v_email)) is distinct from lower(btrim(v_inv.contact)) then
      raise exception 'Sign in with the confirmed invited email address' using errcode = '42501';
    end if;
    insert into public.memberships(user_id, business_id, role) values (v_user, v_inv.business_id, 'staff') on conflict do nothing;
    update public.business_invitations set status = 'accepted', accepted_by = v_user, claimed_by = v_user where id = v_inv.id;
    return jsonb_build_object('business_id', v_inv.business_id, 'status', 'accepted');
  end if;
  if v_inv.claimed_by is not null and v_inv.claimed_by <> v_user then
    raise exception 'Invitation is unavailable or expired' using errcode = '22023';
  end if;
  update public.business_invitations set claimed_by = v_user, status = 'requested' where id = v_inv.id;
  return jsonb_build_object('business_id', v_inv.business_id, 'status', 'requested');
end;
$$;

create function public.approve_business_invite(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_inv public.business_invitations%rowtype; v_business uuid;
begin
  select business_id into v_business from public.business_invitations where id = p_id;
  perform 1 from public.businesses where id = v_business for update;
  if not public.is_owner(v_business) then raise exception 'Owner access required' using errcode = '42501'; end if;
  select * into v_inv from public.business_invitations where id = p_id for update;
  if not found or v_inv.kind <> 'phone' or v_inv.status <> 'requested' or v_inv.claimed_by is null or v_inv.expires_at <= now() then
    raise exception 'Invitation is unavailable or expired' using errcode = '22023';
  end if;
  -- Explicit owner confirmation is required because phone authentication is not enabled.
  insert into public.memberships(user_id, business_id, role) values (v_inv.claimed_by, v_inv.business_id, 'staff') on conflict do nothing;
  update public.business_invitations set status = 'accepted', accepted_by = v_inv.claimed_by where id = p_id;
end;
$$;

-- This function is NOT a browser API. The trusted server derives and validates
-- the entire sale document, actor, quantities, pricing and idempotency key first.
-- Its final write atomically rechecks current membership and the book revision.
create function public.commit_cashier_sale(p_business uuid, p_user uuid, p_document jsonb, p_revision bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_revision bigint;
begin
  perform 1 from public.businesses where id = p_business for update;
  if p_user is null or not exists (
    select 1 from public.memberships where business_id = p_business and user_id = p_user and role in ('owner', 'staff')
  ) then raise exception 'Business access denied' using errcode = '42501'; end if;
  update public.duka_books set document = p_document, revision = revision + 1
    where business_id = p_business and revision = p_revision returning revision into v_revision;
  if not found then raise exception 'Book changed; reload before saving' using errcode = '40001'; end if;
  return v_revision;
end;
$$;

create function public.duka_provision_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_business uuid;
begin
  insert into public.businesses(name, owner_id) values ('My business', new.id) returning id into v_business;
  insert into public.memberships(user_id, business_id, role) values (new.id, v_business, 'owner');
  return new;
end;
$$;
create trigger duka_signup_business after insert on auth.users
for each row execute function public.duka_provision_signup();

revoke all on function public.create_business(text), public.manage_member(uuid, uuid, text),
  public.accept_business_invite(text), public.approve_business_invite(uuid),
  public.commit_cashier_sale(uuid, uuid, jsonb, bigint), public.duka_provision_signup() from public, anon, authenticated;
grant execute on function public.create_business(text), public.manage_member(uuid, uuid, text),
  public.accept_business_invite(text), public.approve_business_invite(uuid) to authenticated;
grant execute on function public.commit_cashier_sale(uuid, uuid, jsonb, bigint) to service_role;

-- Fail closed for any other public base/partitioned table present at application
-- time: enabling RLS adds no permissive policy and never exposes extra records.
do $$
declare t record;
begin
  for t in select n.nspname, c.relname from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    execute format('alter table %I.%I enable row level security', t.nspname, t.relname);
  end loop;
end;
$$;

commit;
