create schema if not exists private;

create function private.health_dashboard_verified_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select lower(u.email)
  from auth.users u
  where u.id = (select auth.uid())
    and u.email_confirmed_at is not null
    and not u.is_anonymous
$$;

revoke execute on function private.health_dashboard_verified_email() from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.health_dashboard_verified_email() to authenticated;

create table public.food_dashboard_plan (
  owner_email text primary key,
  content jsonb not null
);
alter table public.food_dashboard_plan enable row level security;
revoke all on public.food_dashboard_plan from public, anon, authenticated;
grant select (content) on public.food_dashboard_plan to authenticated;
create policy "Verified owner can read their plan"
  on public.food_dashboard_plan for select to authenticated
  using (owner_email = (select private.health_dashboard_verified_email()));
