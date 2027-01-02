-- Event-Karte "New Year at the Reef": für alle, die zum Jahreswechsel auf dem Server "Daedals Riff" waren.
-- Geheim und nicht ziehbar, wird nur gezielt vergeben (give_card).
insert into public.cards (id, person_id, tier, title, subtitle, image, secret, drawable)
values ('jahreswechsel-riff', null, 5, 'New Year at the Reef', '31.12.2026 → 01.01.2027', 'img/riff-neujahr.jpg', true, false)
on conflict (id) do nothing;

-- Vergabe an die 7 Zuschauer, die zwischen 23:55 und 00:05 im Riff waren (Twitch-IDs, von Giin geprüft).
-- give_card vergibt jede Karte höchstens einmal pro Person.
do $$
declare v public.viewers; n int := 0;
begin
  for v in select * from public.viewers
            where twitch_id in ('556858781', '824113440', '682976738', '1156315395', '990042873', '639952070', '710259001') loop
    perform public.give_card(v.twitch_id, v.login, v.display_name, 'jahreswechsel-riff', 'event');
    n := n + 1;
  end loop;
  if n <> 7 then raise exception 'Riff-Karte: % statt 7 Zuschauer gefunden', n; end if;
end $$;
