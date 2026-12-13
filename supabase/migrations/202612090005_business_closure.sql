begin;
alter table public.businesses add column deletion_requested_at timestamptz, add column delete_after timestamptz;
alter table public.businesses add constraint closure_dates check ((deletion_requested_at is null and delete_after is null) or (deletion_requested_at is not null and delete_after=deletion_requested_at+interval '30 days'));
-- Lifecycle columns are not writable through the existing owner rename policy.
revoke update on public.businesses from authenticated;
grant update(name) on public.businesses to authenticated;
create function public.business_closure(p_business uuid,p_cancel boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b public.businesses%rowtype;
begin
 select * into b from public.businesses where id=p_business for update;
 if b.id is null or not public.is_owner(p_business) then raise exception 'Owner access required' using errcode='42501'; end if;
 if b.delete_after<=now() then raise exception 'The recovery period has ended' using errcode='42501'; end if;
 if p_cancel then
 update public.businesses set deletion_requested_at=null,delete_after=null where id=p_business;
 elsif b.deletion_requested_at is null then
 if exists(select 1 from public.subscriptions where business_id=p_business and paystack_subscription_code is not null and not cancel_at_period_end) then
 raise exception 'Stop card renewal in Billing and wait for confirmation before closing this business'; end if;
 update public.businesses set deletion_requested_at=now(),delete_after=now()+interval '30 days' where id=p_business;
 end if;
 return (select jsonb_build_object('deletion_requested_at',deletion_requested_at,'delete_after',delete_after) from public.businesses where id=p_business);
end;$$;
revoke all on function public.business_closure(uuid,boolean) from public,anon;
grant execute on function public.business_closure(uuid,boolean) to authenticated;
create function public.closure_write_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare bid uuid;
begin
 bid:=case when tg_op='DELETE' then old.business_id else new.business_id end;
 perform 1 from public.businesses where id=bid for share;
 if exists(select 1 from public.businesses where id=bid and deletion_requested_at is not null) then
 raise exception 'Business closure pending. Cancel deletion in Settings before changing records' using errcode='23514'; end if;
 if tg_op='DELETE' then return old; end if; return new;
end;$$;
revoke all on function public.closure_write_guard() from public,anon,authenticated;
create trigger closure_guard before insert or update or delete on public.duka_books for each row execute function public.closure_write_guard();
create trigger closure_guard before insert or update or delete on public.memberships for each row execute function public.closure_write_guard();
create trigger closure_guard before insert or update or delete on public.business_invitations for each row execute function public.closure_write_guard();
-- Read helpers deny staff during closure and everybody at expiry. Owner access
-- remains available for recovery; RPC above uses unchanged is_owner for cancellation.
create function public.closure_readable(bid uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.businesses where id=bid and (deletion_requested_at is null or (delete_after>now() and public.is_owner(bid))));$$;
revoke all on function public.closure_readable(uuid) from public,anon;
grant execute on function public.closure_readable(uuid) to authenticated;
create policy closure_read on public.duka_books as restrictive for select to authenticated using(public.closure_readable(business_id));
create policy closure_read on public.businesses as restrictive for select to authenticated using(public.closure_readable(id));
create policy closure_read on public.memberships as restrictive for select to authenticated using(public.closure_readable(business_id));
create policy closure_read on public.business_invitations as restrictive for select to authenticated using(public.closure_readable(business_id));
create policy closure_read on public.subscriptions as restrictive for select to authenticated using(public.closure_readable(business_id));
create policy closure_read on public.billing_payments as restrictive for select to authenticated using(public.closure_readable(business_id));
create function public.closure_metadata_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.deletion_requested_at is not null and (new.name is distinct from old.name or new.owner_id is distinct from old.owner_id) then raise exception 'Cancel business closure before changing settings' using errcode='23514'; end if;
 return new;
end;$$;
revoke all on function public.closure_metadata_guard() from public,anon,authenticated;
create trigger closure_metadata_guard before update on public.businesses for each row execute function public.closure_metadata_guard();
create function public.purge_closed_businesses() returns void language plpgsql security definer set search_path='' as $$
begin
 -- Parent disappears before FK cascades; guards therefore permit only those cascades.
 delete from public.businesses where delete_after<=now();
end;$$;
revoke all on function public.purge_closed_businesses() from public,anon,authenticated,service_role;
create extension if not exists pg_cron;
select cron.schedule('duka-purge-closed-businesses','17 * * * *','select public.purge_closed_businesses()');
commit;
