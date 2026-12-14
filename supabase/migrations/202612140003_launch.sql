-- Launch readiness: invitations can grant the accountant role; platform administrators.

alter table public.business_invitations
  add column if not exists role text not null default 'staff' check (role in ('staff', 'accountant'));

create or replace function public.accept_business_invite(p_token_hash text) returns jsonb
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
    insert into public.memberships(user_id, business_id, role) values (v_user, v_inv.business_id, coalesce(v_inv.role, 'staff')) on conflict do nothing;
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

create or replace function public.approve_business_invite(p_id uuid) returns void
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
  insert into public.memberships(user_id, business_id, role) values (v_inv.claimed_by, v_inv.business_id, coalesce(v_inv.role, 'staff')) on conflict do nothing;
  update public.business_invitations set status = 'accepted', accepted_by = v_inv.claimed_by where id = p_id;
end;
$$;

create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'super_admin' check (role in ('super_admin')),
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from public, anon, authenticated;
