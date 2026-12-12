-- Testphase: am 31.12.2026 um 10:00 Schweizer Zeit alle Test-Karten löschen (Statistiken bleiben)
create or replace function public.reset_test_cards()
returns void language plpgsql security definer set search_path = public as $$
begin
  if extract(year from now() at time zone 'Europe/Zurich') <> 2026 then return; end if;  -- nur einmalig 2026
  delete from draws;
  delete from collection;
  delete from stream_limits;
end $$;
revoke execute on function public.reset_test_cards from public, anon, authenticated;
select cron.schedule('reset-test-cards', '0 9 31 12 *', $$select public.reset_test_cards()$$);
