create or replace function public.patch_food_diary(p_day date, p_changes jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  entry jsonb;
  original_entry jsonb;
  change jsonb;
  path text[];
  parent_path text[];
  depth integer;
begin
  if owner_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_day is null or jsonb_typeof(p_changes) is distinct from 'array' then
    raise exception 'Day and changes are required' using errcode = '22023';
  end if;
  if jsonb_array_length(p_changes) not between 1 and 200 then
    raise exception 'Invalid number of changes' using errcode = '22023';
  end if;

  insert into public.food_diary (user_id, entry_date)
  values (owner_id, p_day)
  on conflict (user_id, entry_date) do nothing;

  select d.data into strict original_entry
  from public.food_diary d
  where d.user_id = owner_id and d.entry_date = p_day
  for update;

  entry := original_entry;
  if jsonb_typeof(entry) <> 'object' then
    raise exception 'Diary entry is not an object' using errcode = '22023';
  end if;

  for change in select value from jsonb_array_elements(p_changes) loop
    if not (change ? 'value') or not coalesce(change ->> 'path' ~
      '^(type|water|hunger|weight|note|status[.][0-5]|(checks|chosen|servings)[.][0-5]:(main|main2|main3|salad|protein|soup|dessert|drink|snackProtein|breakfastBase|breakfastSpread|morningStarter|mealStarter|mealStarterBase|extraStarter)|drinks[.][0-5][.](water|tea|coffee|cocoa|kombucha))$', false)
    then
      raise exception 'Invalid diary field' using errcode = '22023';
    end if;

    path := string_to_array(change ->> 'path', '.');
    if path[1] = 'servings' and change -> 'value' <> 'null'::jsonb then
      if jsonb_typeof(change -> 'value') is distinct from 'object'
         or jsonb_typeof(change -> 'value' -> 'name') is distinct from 'string'
         or length(change -> 'value' ->> 'name') not between 1 and 500
         or not coalesce(change -> 'value' ->> 'unit' in ('г', 'мл'), false)
         or jsonb_typeof(change -> 'value' -> 'amount') is distinct from 'number'
      then
        raise exception 'Invalid serving' using errcode = '22023';
      end if;
      if (change -> 'value' ->> 'amount')::numeric not between 0.01 and 10000 then
        raise exception 'Invalid serving amount' using errcode = '22023';
      end if;
    end if;
    if change -> 'only_if_missing' = 'true'::jsonb and entry #> path is not null then
      continue;
    end if;

    for depth in 1 .. cardinality(path) - 1 loop
      parent_path := path[1:depth];
      if entry #> parent_path is null then
        entry := jsonb_set(entry, parent_path, '{}'::jsonb);
      elsif jsonb_typeof(entry #> parent_path) <> 'object' then
        raise exception 'Diary field parent is not an object' using errcode = '22023';
      end if;
    end loop;
    entry := jsonb_set(entry, path, change -> 'value');
  end loop;

  if entry is distinct from original_entry then
    update public.food_diary
    set data = entry, updated_at = clock_timestamp()
    where user_id = owner_id and entry_date = p_day;
  end if;

  return entry;
end;
$$;
