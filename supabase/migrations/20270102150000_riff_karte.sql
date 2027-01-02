-- Event-Karte "New Year at the Reef": für alle, die zum Jahreswechsel auf dem Server "Daedals Riff" waren.
-- Geheim und nicht ziehbar, wird nur gezielt vergeben (give_card).
insert into public.cards (id, person_id, tier, title, subtitle, image, secret, drawable)
values ('jahreswechsel-riff', null, 5, 'New Year at the Reef', '31.12.2026 → 01.01.2027', 'img/riff-neujahr.jpg', true, false)
on conflict (id) do nothing;
