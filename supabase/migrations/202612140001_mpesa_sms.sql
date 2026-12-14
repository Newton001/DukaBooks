-- M-Pesa payment requests (STK push) and SMS sends.
-- Only the server (service role) reads or writes these tables; browsers have no access.

create table public.mpesa_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  created_by uuid not null,
  phone text not null,
  amount integer not null check (amount > 0),
  reference text not null default '',
  -- The callback URL carries a one-time secret; only its hash is stored.
  secret_hash text not null,
  checkout_id text unique,
  merchant_id text,
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'cancelled')),
  result_code integer,
  result_desc text,
  receipt text,
  paid_phone text,
  paid_amount numeric,
  sale_no text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mpesa_requests_business_idx on public.mpesa_requests (business_id, created_at desc);
alter table public.mpesa_requests enable row level security;
revoke all on public.mpesa_requests from public, anon, authenticated;

create table public.sms_log (
  id bigserial primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  sent_by uuid,
  kind text not null,
  recipient text not null,
  status text not null,
  detail text,
  created_at timestamptz not null default now()
);
create index sms_log_business_idx on public.sms_log (business_id, created_at desc);
alter table public.sms_log enable row level security;
revoke all on public.sms_log from public, anon, authenticated;
