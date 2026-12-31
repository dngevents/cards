-- Neue Person Daedal (Streamer Card) mit allen 4 Stufen, passend zu data/cards.json
-- nr -1: steht in jeder Sammlung auf Platz 1, noch vor Giin (0)
insert into public.persons (id, nr, name) values ('daedal', -1, 'Daedal')
  on conflict (id) do update set nr = excluded.nr, name = excluded.name;
insert into public.cards (id, person_id, tier, image, secret, drawable)
  select 'daedal-' || t, 'daedal', t, 'img/cards/daedal-' || t || '.jpg', false, true from generate_series(1, 4) t
  on conflict (id) do update set person_id = excluded.person_id, tier = excluded.tier, image = excluded.image,
    secret = excluded.secret, drawable = excluded.drawable;

-- Streamzeit eines Jahres (Zürcher Zeit) in Minuten, laufender Stream zählt mit
create or replace function public.stream_minutes(p_year int) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(sum(extract(epoch from least(coalesce(ended_at, now()), y.b) - greatest(started_at, y.a)) / 60), 0)::int
  from streams, (select make_timestamptz(p_year, 1, 1, 0, 0, 0, 'Europe/Zurich') a,
                        make_timestamptz(p_year + 1, 1, 1, 0, 0, 0, 'Europe/Zurich') b) y
  where id not like 'probe-%' and least(coalesce(ended_at, now()), y.b) > greatest(started_at, y.a)
$$;
grant execute on function public.stream_minutes(int) to anon, authenticated;
