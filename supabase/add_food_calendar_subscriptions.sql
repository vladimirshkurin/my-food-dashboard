create table public.food_calendar_subscriptions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  active boolean not null default true
);
create index food_calendar_subscriptions_user_idx on public.food_calendar_subscriptions(user_id);
alter table public.food_calendar_subscriptions enable row level security;
revoke all on public.food_calendar_subscriptions from public, anon, authenticated;
grant select (token_hash, active), insert (token_hash), update (active)
  on public.food_calendar_subscriptions to authenticated;
create policy "Read own calendar links" on public.food_calendar_subscriptions for select to authenticated
  using (user_id=(select auth.uid()));
create policy "Create own calendar link" on public.food_calendar_subscriptions for insert to authenticated
  with check (user_id=(select auth.uid()));
create policy "Disable own calendar links" on public.food_calendar_subscriptions for update to authenticated
  using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()) and not active);

create function private.food_calendar_events(p_token text)
returns table(entry_date date, entry_time text, entry_label text, meal_index bigint)
language sql stable security definer set search_path=''
as $$
  with owner_plan as (
    select u.id, p.content->'plans' as plans
    from public.food_calendar_subscriptions s
    join auth.users u on u.id=s.user_id and u.email_confirmed_at is not null and not u.is_anonymous
    join public.food_dashboard_plan p on p.owner_email=lower(u.email)
    where s.active and p_token ~ '^[0-9a-f]{64}$'
      and s.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')
  ), days as (
    select (now() at time zone 'Europe/Moscow')::date + offset_day as entry_date
    from generate_series(-1,14) offset_day
  )
  select days.entry_date, m.meal->>0,
    case when m.meal->>1 in ('Завтрак','Обед','Перекус','Ужин') then m.meal->>1 else 'Приём пищи' end,
    m.meal_index
  from owner_plan p
  cross join days
  left join public.food_diary d on d.user_id=p.id and d.entry_date=days.entry_date
  cross join lateral jsonb_array_elements(coalesce(p.plans->(d.data->>'type'), p.plans->'Обычный'))
    with ordinality as m(meal,meal_index)
  where m.meal->>0 ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  order by days.entry_date, m.meal_index
$$;
revoke execute on function private.food_calendar_events(text) from public, anon, authenticated;
grant usage on schema private to anon;
grant execute on function private.food_calendar_events(text) to anon;

create function public.food_calendar_events(p_token text)
returns table(entry_date date, entry_time text, entry_label text, meal_index bigint)
language sql stable security invoker set search_path=''
as $$ select * from private.food_calendar_events(p_token) $$;
revoke execute on function public.food_calendar_events(text) from public, anon, authenticated;
grant execute on function public.food_calendar_events(text) to anon;
