-- Apply after 202612090003_billing.sql. Only verified server events may call this RPC.
alter table public.subscriptions add column if not exists last_payment_at timestamptz;
alter table public.subscriptions add column if not exists provider_event_at timestamptz;
create or replace function public.apply_paystack_event(p_id text,p_kind text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.billing_payments%rowtype; s public.subscriptions%rowtype; bid uuid; pc text; customer text; stamp timestamptz; until_at timestamptz; code text; target text; period text; amount_expected integer; processed integer;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Service only'; end if;
 customer:=p_data#>>'{customer,customer_code}';
 pc:=coalesce(p_data#>>'{plan,plan_code}',p_data->>'plan_code');
 code:=coalesce(p_data->>'subscription_code',p_data#>>'{subscription,subscription_code}');
 stamp:=coalesce(nullif(p_data->>'paid_at','')::timestamptz,nullif(p_data->>'createdAt','')::timestamptz,now());
 if p_kind='charge.success' then
  select * into p from public.billing_payments where reference=p_data->>'reference';
  if found then bid:=p.business_id;
  else
   -- Recurring renewals must match the previously bound provider subscription, customer and plan.
   if code is null then raise exception 'Renewal subscription binding required';end if;
   select * into s from public.subscriptions where paystack_customer_code=customer and paystack_subscription_code=code;
   if not found or pc is null then raise exception 'Unbound renewal'; end if;
   select id,case when monthly_plan_code=pc then 'monthly' else 'yearly' end into target,period from public.plans where monthly_plan_code=pc or yearly_plan_code=pc;
   if target is null or target<>s.plan_id or period<>s.billing_period or s.payment_channel<>'card' then raise exception 'Invalid renewal plan'; end if;
   select case when period='monthly' then monthly_amount else yearly_amount end into amount_expected from public.plans where id=target;
   insert into public.billing_payments(business_id,reference,plan_id,billing_period,channel,amount,currency,status) values(s.business_id,p_data->>'reference',target,period,'card',amount_expected,'KES','pending') on conflict(reference) do nothing;
   select * into p from public.billing_payments where reference=p_data->>'reference';bid:=p.business_id;
  end if;
 else
  select business_id into bid from public.subscriptions where paystack_subscription_code=code and paystack_customer_code=customer;
  if bid is null and p_kind='subscription.create' then
   if (select count(distinct business_id) from public.billing_payments where status='success' and channel='card' and provider_data->>'customer_code'=customer and provider_data->>'plan_code'=pc)<>1 then raise exception 'Ambiguous subscription binding';end if;
   select business_id into bid from public.billing_payments where status='success' and channel='card' and provider_data->>'customer_code'=customer and provider_data->>'plan_code'=pc order by paid_at desc limit 1;
  end if;
 end if;
 if bid is null then raise exception 'Unbound billing event'; end if;
 perform pg_advisory_xact_lock(hashtextextended(bid::text,0));
 select * into s from public.subscriptions where business_id=bid for update;
 insert into public.billing_events(id) values(p_id) on conflict do nothing;
 get diagnostics processed=row_count;if processed=0 then return jsonb_build_object('duplicate',true);end if;
 if p_kind='charge.success' then
  select * into p from public.billing_payments where reference=p_data->>'reference' for update;
  if p.status='success' then return jsonb_build_object('duplicate',true);end if;
  if p_data->>'domain' is distinct from 'test' or p_data->>'status' is distinct from 'success' or p_data->>'currency' is distinct from 'KES' or (p_data->>'amount')::bigint is distinct from p.amount::bigint or customer is null then raise exception 'Payment mismatch';end if;
  if p.channel='card' and (pc is null or pc<>(select case when p.billing_period='monthly' then monthly_plan_code else yearly_plan_code end from public.plans where id=p.plan_id)) then raise exception 'Card plan mismatch';end if;
  if p.channel='mobile_money' and coalesce(p_data->>'channel','') not in ('mobile_money','mpesa') then raise exception 'M-Pesa channel mismatch';end if;
  if p.channel='card' and p_data->>'channel' is distinct from 'card' then raise exception 'Card channel mismatch';end if;
  if p.provider_data->>'email' is not null and lower(p.provider_data->>'email')<>lower(coalesce(p_data#>>'{customer,email}','')) then raise exception 'Customer mismatch';end if;
  if p.provider_data->>'customer_code' is not null and p.provider_data->>'customer_code'<>customer then raise exception 'Customer mismatch';end if;
  until_at:=greatest(now(),stamp);
  if s.status in ('active','past_due') and s.plan_id=p.plan_id then until_at:=greatest(until_at,s.current_period_end);end if;
  -- PostgreSQL interval arithmetic clamps month/year endings safely.
  until_at:=until_at+case when p.billing_period='yearly' then interval '1 year' else interval '1 month' end;
  update public.billing_payments set status='success',paid_at=stamp,provider_data=jsonb_build_object('customer_code',customer,'plan_code',pc,'transaction_id',p_data->>'id') where id=p.id;
  -- A delayed old payment is kept in history but cannot overwrite a newer plan.
  if s.last_payment_at is null or stamp>=s.last_payment_at or p.plan_id=s.plan_id then
   update public.subscriptions set plan_id=p.plan_id,status='active',billing_period=p.billing_period,current_period_end=until_at,payment_channel=p.channel,paystack_customer_code=customer,paystack_subscription_code=case when p.reference like 'duka-%' then null else s.paystack_subscription_code end,cancel_at_period_end=false,last_payment_at=greatest(stamp,s.last_payment_at),updated_at=now() where business_id=bid;
  end if;
 elsif p_kind='subscription.create' then
  if code is null or pc is null or not exists(select 1 from public.billing_payments b join public.plans pl on pl.id=b.plan_id where b.business_id=bid and b.status='success' and b.channel='card' and b.provider_data->>'customer_code'=customer and (case when b.billing_period='monthly' then pl.monthly_plan_code else pl.yearly_plan_code end)=pc) then raise exception 'Unpaid subscription';end if;
  update public.subscriptions set paystack_subscription_code=code,updated_at=now() where business_id=bid and payment_channel='card' and paystack_customer_code=customer and plan_id=(select id from public.plans where monthly_plan_code=pc or yearly_plan_code=pc) and (paystack_subscription_code is null or paystack_subscription_code=code);
 elsif p_kind='subscription.disable' then
  update public.subscriptions set cancel_at_period_end=true,provider_event_at=stamp,updated_at=now() where business_id=bid and (provider_event_at is null or provider_event_at<=stamp);
 elsif p_kind='invoice.payment_failed' then
  update public.subscriptions set status='past_due',provider_event_at=stamp,updated_at=now() where business_id=bid and (last_payment_at is null or stamp>last_payment_at) and (provider_event_at is null or stamp>=provider_event_at);
 else raise exception 'Unknown event';end if;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.apply_paystack_event(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_paystack_event(text,text,jsonb) to service_role;
