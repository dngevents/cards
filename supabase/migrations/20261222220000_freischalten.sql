-- Notfall-Befehl "!freischalten atlantis" (Giin 22.12.): öffnet Website, Overlay, Ziehen und Logbuch vor 19:00 Uhr.
-- Ohne Befehl bleibt es beim 31.12.2026, 19:00 Zürich. Gespeichert in internal.open_at.
create or replace function public.log_open_at() returns timestamptz language sql stable security definer set search_path = public as $$
  select least('2026-12-31 19:00+01'::timestamptz, (select (value ->> 'at')::timestamptz from internal where key = 'open_at'));
$$;

-- Ist alles offen? Öffentlich, damit Website und Overlay fragen können
create or replace function public.site_open() returns boolean language sql stable security definer set search_path = public as $$
  select now() >= log_open_at();
$$;

-- Wirkt erst ab 31.12., 10:05 (nach dem Löschen der Testkarten um 10:00) und nur einmal. true = gerade freigeschaltet
create or replace function public.unlock_all(p_who text) returns boolean language plpgsql security definer set search_path = public as $$
declare v_new int;
begin
  if now() < '2026-12-31 10:05+01'::timestamptz or site_open() then return false; end if;
  insert into internal (key, value) values ('open_at', jsonb_build_object('at', now(), 'who', p_who)) on conflict (key) do nothing;
  get diagnostics v_new = row_count;
  return v_new = 1;
end $$;

revoke execute on function public.log_open_at, public.site_open, public.unlock_all from public, anon, authenticated;
grant execute on function public.site_open to anon, authenticated, service_role;
grant execute on function public.unlock_all to service_role;
