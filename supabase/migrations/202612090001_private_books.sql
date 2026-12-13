create table public.duka_books (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 document jsonb not null check (jsonb_typeof(document) = 'object' and document ?& array['shop','items','tx','whs']),
 revision bigint not null default 1 check(revision > 0),
 updated_at timestamptz not null default now()
);
alter table public.duka_books enable row level security;
revoke all on public.duka_books from anon, authenticated;
grant select, insert, update on public.duka_books to authenticated;
create policy owner_read on public.duka_books for select to authenticated using ((select auth.uid()) = owner_id);
create policy owner_create on public.duka_books for insert to authenticated with check ((select auth.uid()) = owner_id and revision = 1);
create policy owner_update on public.duka_books for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create function public.duka_revision_guard() returns trigger language plpgsql set search_path = '' as $$ begin
 if new.owner_id <> old.owner_id or new.revision <> old.revision + 1 then raise exception 'Invalid book revision'; end if;
 new.updated_at = now(); return new;
end; $$;
create trigger duka_revision before update on public.duka_books for each row execute function public.duka_revision_guard();
