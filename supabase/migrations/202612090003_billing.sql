-- Billing source of truth. Apply transactionally; never rewrites financial documents.
begin;
lock table public.businesses in share row exclusive mode;
lock table public.duka_books in share row exclusive mode;
lock table public.memberships in share row exclusive mode;

create table public.plans (
 id text primary key check (id in ('free','duka','biashara')),
 name text not null,
 monthly_amount integer not null check(monthly_amount >= 0),
 yearly_amount integer not null check(yearly_amount >= 0),
 max_users integer check(max_users > 0), max_products integer check(max_products > 0),
 max_monthly_sales integer check(max_monthly_sales > 0),
 features jsonb not null default '{}'::jsonb check(jsonb_typeof(features)='object'),
 monthly_plan_code text unique, yearly_plan_code text unique
);
insert into public.plans(id,name,monthly_amount,yearly_amount,max_users,max_products,max_monthly_sales,features) values
 ('free','Free',0,0,1,50,200,'{"low_stock_alerts":false,"reports":false,"csv_export":false,"all_exports":false,"multiple_branches":false,"priority_support":false,"recovery_export":true}'),
 ('duka','Duka',75000,750000,3,null,null,'{"low_stock_alerts":true,"reports":true,"csv_export":true,"all_exports":false,"multiple_branches":false,"priority_support":false,"recovery_export":true}'),
 ('biashara','Biashara',250000,2500000,10,null,null,'{"low_stock_alerts":true,"reports":true,"csv_export":true,"all_exports":true,"multiple_branches":true,"priority_support":true,"recovery_export":true}');
create table public.subscriptions (
 business_id uuid primary key references public.businesses(id) on delete cascade,
 plan_id text not null references public.plans(id),
 status text not null check(status in ('trialing','active','past_due','expired')),
 billing_period text not null default 'monthly' check(billing_period in ('monthly','yearly')),
 current_period_end timestamptz not null,
 paystack_customer_code text, paystack_subscription_code text unique,
 payment_channel text check(payment_channel in ('card','mobile_money')),
 cancel_at_period_end boolean not null default false,
 updated_at timestamptz not null default now()
);
create table public.billing_payments (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id) on delete cascade,
 reference text not null unique,
 plan_id text not null references public.plans(id),
 billing_period text not null check(billing_period in ('monthly','yearly')),
 channel text not null check(channel in ('card','mobile_money')),
 amount integer not null check(amount > 0), currency text not null default 'KES' check(currency='KES'),
 status text not null default 'pending' check(status in ('pending','success','failed','abandoned')),
 provider_data jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now(), paid_at timestamptz
);
create index billing_payments_business_created_idx on public.billing_payments(business_id,created_at desc);
create table public.billing_events(id text primary key, created_at timestamptz not null default now());
-- Private monotonic usage ledger: deleting/voiding/backdating a sale never refunds quota.
create table public.billing_sale_usage (
 business_id uuid not null references public.businesses(id) on delete cascade,
 sale_id text not null,
 usage_month date not null,
 created_at timestamptz not null default now(),
 primary key(business_id,sale_id)
);
create index billing_sale_usage_month_idx on public.billing_sale_usage(business_id,usage_month);
alter table public.plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.billing_payments enable row level security;
alter table public.billing_events enable row level security;
alter table public.billing_sale_usage enable row level security;
revoke all on public.plans, public.subscriptions, public.billing_payments, public.billing_events, public.billing_sale_usage from public,anon,authenticated;
grant select on public.plans,public.subscriptions,public.billing_payments to authenticated;
grant all on public.plans,public.subscriptions,public.billing_payments,public.billing_events,public.billing_sale_usage to service_role;
create policy plans_read on public.plans for select to authenticated using(true);
create policy subscription_owner_read on public.subscriptions for select to authenticated using(public.is_owner(business_id));
create policy payment_owner_read on public.billing_payments for select to authenticated using(public.is_owner(business_id));
-- No client write policies, including no policy at all on events or usage.

insert into public.subscriptions(business_id,plan_id,status,current_period_end)
 select id,'duka','trialing',now()+interval '14 days' from public.businesses;
create function public.billing_provision_trial() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.subscriptions(business_id,plan_id,status,current_period_end)
 values(new.id,'duka','trialing',now()+interval '14 days');
 return new;
end;
$$;
create trigger billing_business_trial after insert on public.businesses
 for each row execute function public.billing_provision_trial();
revoke all on function public.billing_provision_trial() from public,anon,authenticated;

-- Existing usage is charged to its original valid calendar month; new sale IDs
-- are always charged to the actual Nairobi month, never to a client-supplied date.
insert into public.billing_sale_usage(business_id,sale_id,usage_month)
select d.business_id,t->>'id',
 case when t->>'date' ~ '^\d{4}-\d{2}-\d{2}$' then
   case when substring(t->>'date',6,2)::int between 1 and 12
     then make_date(greatest(1,substring(t->>'date',1,4)::int),substring(t->>'date',6,2)::int,1)
     else date_trunc('month',now() at time zone 'Africa/Nairobi')::date end
 else date_trunc('month',now() at time zone 'Africa/Nairobi')::date end
from public.duka_books d cross join lateral jsonb_array_elements(d.document->'tx') t
where t->>'type'='sale' and nullif(t->>'id','') is not null
on conflict do nothing;

-- Internal helper is deliberately not exposed through PostgREST. Triggers need
-- this during signup provisioning, when auth.uid() may not yet exist.
create function public.billing_effective_entitlements(p_business uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s public.subscriptions%rowtype; p public.plans%rowtype; effective_id text;
begin
 select * into s from public.subscriptions where business_id=p_business;
 effective_id := case when s.status in ('trialing','active','past_due') and s.current_period_end>now() then s.plan_id else 'free' end;
 select * into strict p from public.plans where id=effective_id;
 return jsonb_build_object('plan_id',p.id,'name',p.name,'max_users',p.max_users,
  'max_products',p.max_products,'max_monthly_sales',p.max_monthly_sales,'features',p.features,
  'current_period_end',s.current_period_end,'status',case when s.current_period_end<=now() then 'expired' else coalesce(s.status,'expired') end,
  'billing_period',coalesce(s.billing_period,'monthly'),'payment_channel',s.payment_channel);
end;
$$;
revoke all on function public.billing_effective_entitlements(uuid) from public,anon,authenticated;
create function public.get_entitlements(p_business uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if coalesce(auth.role(),'') <> 'service_role' and not public.is_member(p_business) then
  raise exception 'Business access denied' using errcode='42501';
 end if;
 if not exists(select 1 from public.businesses where id=p_business) then
  raise exception 'Business access denied' using errcode='42501';
 end if;
 return public.billing_effective_entitlements(p_business);
end;
$$;
revoke all on function public.get_entitlements(uuid) from public,anon,authenticated;
grant execute on function public.get_entitlements(uuid) to authenticated,service_role;

create function public.billing_membership_limit() returns trigger
language plpgsql security definer set search_path='' as $$
declare e jsonb; n integer; cap integer;
begin
 if tg_op='UPDATE' and new.business_id=old.business_id then return new; end if;
 -- Match existing manage_member/commit_cashier_sale locking order.
 perform 1 from public.businesses where id=new.business_id for update;
 if exists(select 1 from public.memberships where business_id=new.business_id and user_id=new.user_id) then return new; end if;
 e:=public.billing_effective_entitlements(new.business_id); cap:=(e->>'max_users')::integer;
 select count(*) into n from public.memberships where business_id=new.business_id;
 if cap is not null and n>=cap then
  raise exception 'User limit reached. Upgrade your plan or remove a user before adding staff.' using errcode='23514';
 end if;
 return new;
end;
$$;
create trigger billing_membership_quota before insert or update of business_id on public.memberships
 for each row execute function public.billing_membership_limit();
revoke all on function public.billing_membership_limit() from public,anon,authenticated;

create function public.billing_book_limit() returns trigger
language plpgsql security definer set search_path='' as $$
declare e jsonb; prior jsonb:='{}'::jsonb; cap integer; used integer; incoming integer;
 month_key date:=date_trunc('month',now() at time zone 'Africa/Nairobi')::date;
 k text; fresh boolean:=false; over_limit boolean:=false;
begin
 -- A row update already serializes books. Use a transaction advisory lock for
 -- inserts and usage as well; no business-row lock here (avoids inverse lock
 -- order against commit_cashier_sale, which locks business before the book).
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.business_id::text,924731));
 if tg_op='UPDATE' then prior:=old.document; end if;
 e:=public.billing_effective_entitlements(new.business_id);
 foreach k in array array['items','tx','whs','contacts','emps','boms','notes','shifts','held','quotes','coa','payaccs','reps','tiers','cats'] loop
  if jsonb_typeof(coalesce(new.document->k,'[]'::jsonb)) <> 'array' then
   raise exception 'Invalid business record list' using errcode='23514';
  end if;
  if exists(select 1 from jsonb_array_elements(coalesce(new.document->k,'[]'::jsonb)) a
   where not exists(select 1 from jsonb_array_elements(coalesce(prior->k,'[]'::jsonb)) b where b=a or (nullif(a->>'id','') is not null and b->>'id'=a->>'id'))) then fresh:=true; end if;
 end loop;
 -- IDs are necessary to enforce stable quotas across restores and repeated saves.
 if exists(select 1 from jsonb_array_elements(coalesce(new.document->'items','[]'::jsonb)) a where nullif(a->>'id','') is null)
 or exists(select 1 from jsonb_array_elements(coalesce(new.document->'tx','[]'::jsonb)) a where a->>'type'='sale' and nullif(a->>'id','') is null) then
  raise exception 'Products and sales require stable IDs' using errcode='23514';
 end if;
 if (select count(*) from jsonb_array_elements(coalesce(new.document->'items','[]'::jsonb))) <>
 (select count(distinct a->>'id') from jsonb_array_elements(coalesce(new.document->'items','[]'::jsonb)) a)
 or (select count(*) from jsonb_array_elements(coalesce(new.document->'tx','[]'::jsonb)) a where a->>'type'='sale') <>
 (select count(distinct a->>'id') from jsonb_array_elements(coalesce(new.document->'tx','[]'::jsonb)) a where a->>'type'='sale') then
  raise exception 'Duplicate product or sale IDs' using errcode='23514';
 end if;
 cap:=(e->>'max_products')::integer;
 if cap is not null and jsonb_array_length(coalesce(new.document->'items','[]'::jsonb))>cap then
  over_limit:=true;
 end if;
 if not coalesce((e->'features'->>'multiple_branches')::boolean,false)
 and jsonb_array_length(coalesce(new.document->'whs','[]'::jsonb))>1 then over_limit:=true; end if;
 cap:=(e->>'max_users')::integer;
 if cap is not null and (select count(*) from public.memberships where business_id=new.business_id)>cap then over_limit:=true; end if;
 select count(*) into used from public.billing_sale_usage where business_id=new.business_id and usage_month=month_key;
 select count(distinct a->>'id') into incoming from jsonb_array_elements(coalesce(new.document->'tx','[]'::jsonb)) a
 where a->>'type'='sale' and not exists(select 1 from public.billing_sale_usage u where u.business_id=new.business_id and u.sale_id=a->>'id');
 cap:=(e->>'max_monthly_sales')::integer;
 if cap is not null and used+incoming>cap then over_limit:=true; end if;
 if over_limit and (fresh or incoming>0) then
  raise exception 'Plan limit reached. Upgrade to create records. Existing data and recovery downloads remain available.' using errcode='23514';
 end if;
 insert into public.billing_sale_usage(business_id,sale_id,usage_month)
 select new.business_id,a->>'id',month_key from jsonb_array_elements(coalesce(new.document->'tx','[]'::jsonb)) a
 where a->>'type'='sale' on conflict do nothing;
 return new;
end;
$$;
-- Additive trigger: canonical ownership and existing revision/CAS guards remain intact.
create trigger billing_book_quota before insert or update of document on public.duka_books
 for each row execute function public.billing_book_limit();
revoke all on function public.billing_book_limit() from public,anon,authenticated;
commit;
