-- Historia stanowisk handlowców (30.12.2026): od kiedy które stanowisko obowiązuje, żeby awans nie zmieniał zamkniętych
-- kwartałów w prowizjach. reports.traders ma tylko stanowisko bieżące; każdą jego zmianę dopisuje tu wyzwalacz,
-- niezależnie od tego, czy zapisał ją profil w Intranecie (set_trader_level), czy Settings (sales_settings_save).
-- Stanowisko puste (null) = poza zespołem sprzedaży od tego dnia. Można uruchomić ponownie.

create table if not exists reports.trader_level_history (
  employee_id bigint not null references core.employees (id) on delete cascade,
  valid_from date not null,
  ict_level text references reports.ict_levels (level) on update cascade,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (employee_id, valid_from)
);
alter table reports.trader_level_history enable row level security;
revoke all on reports.trader_level_history from public, anon, authenticated;
grant select on reports.trader_level_history to service_role;

create or replace function reports.log_trader_level() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  v_from date := coalesce(new.level_since, current_date);
begin
  if tg_op = 'INSERT' then
    if new.ict_level is null then return new; end if;
  elsif new.ict_level is not distinct from old.ict_level then
    if new.level_since is not distinct from old.level_since or new.ict_level is null then return new; end if;
    -- To samo stanowisko z poprawioną datą: przesuwa się jego ostatni wpis.
    delete from reports.trader_level_history h
    where h.employee_id = new.employee_id
      and h.valid_from = (select max(x.valid_from) from reports.trader_level_history x where x.employee_id = new.employee_id);
  end if;
  -- Bieżące stanowisko jest zawsze ostatnie: wpisy od tego dnia przestają obowiązywać.
  delete from reports.trader_level_history h where h.employee_id = new.employee_id and h.valid_from >= v_from;
  insert into reports.trader_level_history (employee_id, valid_from, ict_level, updated_at, updated_by)
  values (new.employee_id, v_from, new.ict_level, now(), new.updated_by);
  return new;
end $$;
revoke all on function reports.log_trader_level() from public, anon, authenticated;

create or replace trigger trader_level_history
after insert or update of ict_level, level_since on reports.traders
for each row execute function reports.log_trader_level();

-- Stan na start: bieżące stanowiska z ich datą „od”.
insert into reports.trader_level_history (employee_id, valid_from, ict_level, updated_by)
select employee_id, coalesce(level_since, current_date), ict_level, updated_by from reports.traders where ict_level is not null
on conflict (employee_id, valid_from) do nothing;

-- Stanowisko osoby w danym dniu (np. pierwszym dniu kwartału); null = poza zespołem sprzedaży albo brak wpisu.
create or replace function reports.f_trader_level_on(p_employee_id bigint, p_day date) returns text
language sql stable security definer set search_path to '' as $$
  select h.ict_level from reports.trader_level_history h
  where h.employee_id = p_employee_id and h.valid_from <= p_day
  order by h.valid_from desc limit 1
$$;
revoke all on function reports.f_trader_level_on(bigint, date) from public, anon, authenticated;
grant execute on function reports.f_trader_level_on(bigint, date) to service_role;
