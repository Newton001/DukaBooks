-- M1: accounts. User profiles, invitations by shareable link, member listing, the caller's permissions.

-- ---------------------------------------------------------------------------------------------
-- Profiles: display name and preferred language for each signed-in person.
-- ---------------------------------------------------------------------------------------------
create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  full_name text check (char_length(full_name) <= 120),
  locale text not null default 'en' check (locale in ('en', 'sw')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (user_id, full_name, locale)
  values (
    new.id,
    left(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), 120),
    case when new.raw_user_meta_data ->> 'locale' = 'sw' then 'sw' else 'en' end)
  on conflict (user_id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
create policy profiles_own_read on public.profiles for select to authenticated using (user_id = auth.uid());
create policy profiles_own_update on public.profiles for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.profiles from anon;
revoke insert, delete, truncate on public.profiles from authenticated;
revoke update on public.profiles from authenticated;
grant update (full_name, locale) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------------------------
-- The caller's permissions in an organisation (drives what the UI shows; the database enforces).
-- ---------------------------------------------------------------------------------------------
create or replace function public.my_permissions(p_org uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(rp.permission order by rp.permission), '{}')
  from public.memberships m
  join public.role_permissions rp on rp.role = m.role
  where m.org_id = p_org and m.user_id = auth.uid();
$$;

-- Members of an organisation with their contact details. Only for members of that organisation.
create or replace function public.org_members(p_org uuid)
returns table (user_id uuid, role public.app_role, full_name text, email text, phone text, joined_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.user_id, m.role, p.full_name, u.email::text, u.phone::text, m.created_at
  from public.memberships m
  join auth.users u on u.id = m.user_id
  left join public.profiles p on p.user_id = m.user_id
  where m.org_id = p_org and public.is_member(p_org)
  order by m.created_at;
$$;

-- ---------------------------------------------------------------------------------------------
-- Invitations: the inviter shares a link (WhatsApp, SMS or email). Only a hash of the token is
-- stored. The link works once, for the invited email or phone, within 7 days.
-- ---------------------------------------------------------------------------------------------
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  email text check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text check (phone ~ '^254[17][0-9]{8}$'),
  role public.app_role not null check (role <> 'owner'),
  token_hash bytea not null unique,
  invited_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id),
  revoked_at timestamptz,
  check (email is not null or phone is not null)
);
create index invitations_org_idx on public.invitations (org_id, created_at desc);

alter table public.invitations enable row level security;
create policy invitations_read on public.invitations for select to authenticated
  using (public.has_perm(org_id, 'members.manage'));
create policy invitations_revoke on public.invitations for update to authenticated
  using (public.has_perm(org_id, 'members.manage')) with check (public.has_perm(org_id, 'members.manage'));
revoke all on public.invitations from anon;
revoke insert, delete, truncate on public.invitations from authenticated;
revoke update on public.invitations from authenticated;
grant update (revoked_at) on public.invitations to authenticated;

-- Phone numbers are stored as 2547XXXXXXXX / 2541XXXXXXXX (Supabase Auth stores them without '+').
create or replace function public.normalise_ke_phone(p text)
returns text language sql immutable set search_path = '' as $$
  select case
    when d ~ '^254[17][0-9]{8}$' then d
    when d ~ '^0[17][0-9]{8}$' then '254' || substr(d, 2)
    when d ~ '^[17][0-9]{8}$' then '254' || d
  end
  from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x;
$$;

create or replace function public.create_invitation(p_org uuid, p_role public.app_role, p_email text default null, p_phone text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_token text;
  v_email text := nullif(lower(trim(p_email)), '');
  v_phone text := public.normalise_ke_phone(p_phone);
  v_id uuid;
begin
  if not public.has_perm(p_org, 'members.manage') then
    raise exception 'FORBIDDEN: inviting people needs the members.manage permission' using errcode = '42501';
  end if;
  if nullif(trim(coalesce(p_phone, '')), '') is not null and v_phone is null then
    raise exception 'INVALID_PHONE: use a Kenyan mobile number, for example 0712 345 678' using errcode = '22023';
  end if;
  if v_email is null and v_phone is null then
    raise exception 'INVALID: give an email address or a phone number' using errcode = '22023';
  end if;
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.invitations (org_id, email, phone, role, token_hash, invited_by)
  values (p_org, v_email, v_phone, p_role, sha256(convert_to(v_token, 'UTF8')), auth.uid())
  returning id into v_id;
  perform public.audit(p_org, 'member.invite', 'invitation', v_id::text,
    jsonb_build_object('email', v_email, 'phone', v_phone, 'role', p_role));
  return v_token;
end;
$$;

-- What an invitation link is for, so the page can say "Join X as Y" before the person accepts.
create or replace function public.invitation_preview(p_token text)
returns table (org_name text, role public.app_role, email text, phone text, status text)
language sql stable security definer set search_path = '' as $$
  select o.name, i.role, i.email, i.phone,
    case when i.revoked_at is not null then 'revoked'
         when i.accepted_at is not null then 'used'
         when i.expires_at < now() then 'expired'
         else 'open' end
  from public.invitations i join public.organizations o on o.id = i.org_id
  where i.token_hash = sha256(convert_to(p_token, 'UTF8'));
$$;

create or replace function public.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v public.invitations;
  v_email text;
  v_phone text;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  select * into v from public.invitations where token_hash = sha256(convert_to(p_token, 'UTF8')) for update;
  if not found or v.revoked_at is not null then
    raise exception 'INVITE_INVALID: this invitation does not exist or was cancelled' using errcode = 'P0001';
  end if;
  if v.accepted_at is not null then
    raise exception 'INVITE_USED: this invitation has already been used' using errcode = 'P0001';
  end if;
  if v.expires_at < now() then
    raise exception 'INVITE_EXPIRED: this invitation has expired. Ask for a new one.' using errcode = 'P0001';
  end if;
  select lower(u.email), public.normalise_ke_phone(u.phone) into v_email, v_phone from auth.users u where u.id = auth.uid();
  if not ((v.email is not null and v.email = v_email) or (v.phone is not null and v.phone = v_phone)) then
    raise exception 'INVITE_WRONG_ACCOUNT: sign in with the email or phone number the invitation was sent to'
      using errcode = 'P0001';
  end if;
  insert into public.memberships (org_id, user_id, role, invited_by)
  values (v.org_id, auth.uid(), v.role, v.invited_by)
  on conflict (org_id, user_id) do nothing;
  update public.invitations set accepted_at = now(), accepted_by = auth.uid() where id = v.id;
  perform public.audit(v.org_id, 'member.join', 'invitation', v.id::text, jsonb_build_object('role', v.role));
  return v.org_id;
end;
$$;

revoke execute on function public.create_invitation(uuid, public.app_role, text, text) from public, anon;
revoke execute on function public.accept_invitation(text) from public, anon;
revoke execute on function public.invitation_preview(text) from public;
revoke execute on function public.org_members(uuid) from public, anon;
revoke execute on function public.my_permissions(uuid) from public, anon;
grant execute on function public.create_invitation(uuid, public.app_role, text, text) to authenticated;
grant execute on function public.accept_invitation(text) to authenticated;
grant execute on function public.invitation_preview(text) to anon, authenticated;
grant execute on function public.org_members(uuid) to authenticated;
grant execute on function public.my_permissions(uuid) to authenticated;
