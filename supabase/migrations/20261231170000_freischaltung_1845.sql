-- Freischaltung am 31.12.2026 um 18:45 Zürich statt 19:00 (Giin 31.12.). "!freischalten atlantis" geht weiterhin früher.
create or replace function public.log_open_at() returns timestamptz language sql stable security definer set search_path = public as $$
  select least('2026-12-31 18:45+01'::timestamptz, (select (value ->> 'at')::timestamptz from internal where key = 'open_at'));
$$;
