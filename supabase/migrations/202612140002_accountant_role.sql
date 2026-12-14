-- Accountant: a read-only member who can open the books, reports and exports,
-- but cannot sell, save changes, manage staff or billing. Enforced in /api/business.
alter table public.memberships drop constraint if exists memberships_role_check;
alter table public.memberships add constraint memberships_role_check check (role in ('owner', 'staff', 'accountant'));

create or replace function public.manage_member(p_business uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid;
begin
  select owner_id into v_owner from public.businesses where id = p_business for update;
  if not public.is_owner(p_business) then raise exception 'Owner access required' using errcode = '42501'; end if;
  if p_role is null or p_role not in ('owner', 'staff', 'accountant', 'remove') then raise exception 'Invalid role' using errcode = '22023'; end if;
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
