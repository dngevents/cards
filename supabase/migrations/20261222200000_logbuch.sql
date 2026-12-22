-- Daedal's Logbook: Streamer-Achievements (Giin 22.12.: fertig bis 31.12., sichtbar ab 31.12.2026, 19:00 Zürich)
-- Ablauf: Twitch-Ereignisse -> log_events / stream_stats -> log_eval() -> log_unlocks -> logbook() (Website, Overlay)
-- Nichts davon ist direkt lesbar: die Tabellen haben keine Policy, öffentlich sind nur die Funktionen ganz unten.
-- Die Jahreszähler laufen vom 01.01.2027 bis 31.12.2027 (Zürich).

create table public.log_defs (
  n       int primary key,                 -- Nummer auf der Karte (A/02)
  chapter text not null check (chapter in ('s', 'c', 'k', 'g')),
  name    text not null,
  sub     text not null,                   -- Untertitel auf der Karte (englisch)
  de      text not null,                   -- Bedingung (deutsch, steht auf der Buchseite)
  kind    text not null default 'uniq' check (kind in ('tier', 'season', 'holiday', 'uniq')),
  goals   jsonb not null default '[]',     -- Stufen: Zahlen oder Namen
  unit    text not null default '',
  secret  boolean not null default false,
  soon    boolean not null default false   -- zählt mit, wird aber noch nicht gezeigt
);
create table public.log_state (            -- aktueller Stand für die Anzeige
  n     int primary key references public.log_defs(n) on delete cascade,
  prog  text,
  extra jsonb not null default '[]',       -- [["Label","Wert"], ...]
  parts jsonb not null default '[]'        -- Fortschritt je Einzelkarte (Jahreszeiten, Feiertage)
);
create table public.log_unlocks (
  n  int not null references public.log_defs(n) on delete cascade,
  k  int not null default 1,
  at timestamptz not null default now(),
  primary key (n, k)
);
create table public.log_images (           -- nur für geheime Karten (Bild als data:-URL)
  n    int primary key references public.log_defs(n) on delete cascade,
  data text not null
);
create table public.log_commands (cmd text primary key, n int not null);
create table public.log_events (
  id        bigserial primary key,
  kind      text not null,
  amount    int not null default 1,
  who_id    text,
  who       text,
  stream_id text,
  at        timestamptz not null default now()
);
create index on public.log_events (kind, at);
create table public.stream_stats (
  stream_id text primary key,
  chat      int not null default 0,
  peak      int not null default 0,        -- höchste gleichzeitige Zuschauerzahl
  peak_at   timestamptz,
  vips      int not null default 0,        -- meiste VIPs gleichzeitig im Chat
  mod_ticks int not null default 0,        -- Messungen, bei denen die Mod-Liste bekannt war
  shared    boolean not null default false -- gemeinsamer Chat mit anderen Streamern
);
create table public.stream_counts (        -- welche Zuschauerzahlen wurden gemessen
  stream_id text not null, viewers int not null, at timestamptz not null default now(),
  primary key (stream_id, viewers)
);
create table public.stream_viewers (
  stream_id text not null, twitch_id text not null, login text, name text,
  mod_ticks int not null default 0,
  primary key (stream_id, twitch_id)
);

alter table public.log_defs       enable row level security;
alter table public.log_state      enable row level security;
alter table public.log_unlocks    enable row level security;
alter table public.log_images     enable row level security;
alter table public.log_commands   enable row level security;
alter table public.log_events     enable row level security;
alter table public.stream_stats   enable row level security;
alter table public.stream_counts  enable row level security;
alter table public.stream_viewers enable row level security;
revoke all on public.log_defs, public.log_state, public.log_unlocks, public.log_images, public.log_commands,
  public.log_events, public.stream_stats, public.stream_counts, public.stream_viewers from anon, authenticated;

alter table public.viewer_stats add column if not exists first_chat_at timestamptz;
-- wer schon geschrieben hat, ist kein neuer Chatter mehr (gezählt wird seit 12.12.2026)
update public.viewer_stats set first_chat_at = '2026-12-12' where chat_messages > 0 and first_chat_at is null;

-- ---------- Kleine Helfer ----------
create or replace function public.log_y0() returns timestamptz language sql immutable as $$ select '2027-01-01 00:00+01'::timestamptz $$;
create or replace function public.log_y1() returns timestamptz language sql immutable as $$ select '2028-01-01 00:00+01'::timestamptz $$;
create or replace function public.log_open_at() returns timestamptz language sql immutable as $$ select '2026-12-31 19:00+01'::timestamptz $$;
create or replace function public.log_z(t timestamptz) returns timestamp language sql stable as $$ select t at time zone 'Europe/Zurich' $$;
create or replace function public.log_day(t timestamptz) returns text language sql stable as $$ select to_char(t at time zone 'Europe/Zurich', 'DD.MM.YYYY') $$;
create or replace function public.log_num(x numeric) returns text language sql stable as $$ select replace(to_char(x, 'FM999,999,999,990'), ',', '''') $$;
create or replace function public.log_dur(i interval) returns text language sql stable as $$
  select floor(extract(epoch from i) / 3600)::int || ':' || lpad((floor(extract(epoch from i) / 60)::int % 60)::text, 2, '0') || ' h' $$;
create or replace function public.log_bot(p_login text) returns boolean language sql immutable as $$
  select lower(coalesce(p_login, '')) in ('nightbot', 'streamelements', 'streamlabs', 'moobot', 'fossabot', 'wizebot', 'mixitupapp',
    'sery_bot', 'soundalerts', 'streamstickers', 'kofistreambot', 'own3d', 'tangiabot', 'blerp', 'botrixoficial', 'pretzelrocks', 'commanderroot') $$;

-- Streams zusammenhängend: Abbruch mit höchstens 10 Min Pause zählt als derselbe Stream
create or replace function public.log_sessions(p_now timestamptz)
returns table (nr bigint, s timestamptz, e timestamptz, live boolean, ids text[], gaps int)
language sql stable security definer set search_path = public as $$
  with a as (select id, started_at s, least(coalesce(ended_at, p_now), p_now) e, (ended_at is null or ended_at > p_now) live
               from streams where id not like 'probe-%' and started_at <= p_now),
       b as (select *, max(a.e) over (order by a.s, a.id rows between unbounded preceding and 1 preceding) pe from a),
       c as (select *, sum(case when pe is null or b.s - pe > interval '10 minutes' then 1 else 0 end) over (order by b.s, b.id) g from b)
  select g, min(c.s), max(c.e), bool_or(c.live), array_agg(id order by c.s), count(*)::int - 1 from c group by g;
$$;

create or replace function public.log_unlock(p_n int, p_k int, p_at timestamptz)
returns void language sql security definer set search_path = public as $$
  insert into log_unlocks (n, k, at) select p_n, p_k, p_at where exists (select 1 from log_defs where n = p_n) on conflict do nothing;
$$;
create or replace function public.log_put(p_n int, p_prog text, p_extra jsonb default '[]', p_parts jsonb default '[]')
returns void language sql security definer set search_path = public as $$
  insert into log_state (n, prog, extra, parts)
  select p_n, p_prog, coalesce((select jsonb_agg(x) from jsonb_array_elements(p_extra) x where x ->> 1 is not null), '[]'), p_parts
   where exists (select 1 from log_defs where n = p_n)
  on conflict (n) do update set prog = excluded.prog, extra = excluded.extra, parts = excluded.parts;
$$;
-- Stufen-Achievement: Wert mit den Zielen vergleichen
create or replace function public.log_set(p_n int, p_val numeric, p_now timestamptz, p_prog text default null, p_extra jsonb default '[]')
returns void language plpgsql security definer set search_path = public as $$
declare g record;
begin
  perform log_put(p_n, coalesce(p_prog, log_num(coalesce(p_val, 0))), p_extra);
  for g in select t.v, t.k from log_defs d, jsonb_array_elements(d.goals) with ordinality t(v, k) where d.n = p_n loop
    if coalesce(p_val, 0) >= (g.v #>> '{}')::numeric then perform log_unlock(p_n, g.k::int, p_now); end if;
  end loop;
end $$;

-- Platzhalter: die Auswertung der geheimen Karten kommt aus der verschlüsselten Migration
create or replace function public.log_eval_secret(p_now timestamptz) returns void language sql as $$ select $$;

-- ---------- Auswertung ----------
create or replace function public.log_eval(p_now timestamptz default now())
returns void language plpgsql security definer set search_path = public as $$
declare
  y0 timestamptz := log_y0(); y1 timestamptz := log_y1();
  r record; a numeric; b numeric; t text; i int; v jsonb; f timestamptz;
  hol date[][] := array[['2027-03-26','2027-03-29'], ['2027-07-19','2027-08-20'], ['2027-10-31','2027-10-31'], ['2027-12-24','2027-12-26']];
begin
  if p_now < y0 then return; end if;
  perform pg_advisory_xact_lock(2027);

  -- Zwischentabellen: Streams 2027, Ziehungen 2027
  create temp table if not exists _s (nr bigint, s timestamptz, e timestamptz, live boolean, ids text[], gaps int, d date) on commit drop;
  create temp table if not exists _d (id bigint, twitch_id text, card_id text, tier smallint, source text, bumped boolean, stream_id text, at timestamptz) on commit drop;
  truncate _s; truncate _d;
  insert into _s select x.*, log_z(greatest(x.s, y0))::date from log_sessions(least(p_now, y1)) x where x.e >= y0 and x.s < y1;
  insert into _d select d.id, d.twitch_id, d.card_id, c.tier, d.source, d.bumped, d.stream_id, d.created_at from draws d join cards c on c.id = d.card_id
    where d.created_at >= y0 and d.created_at < y1 and d.created_at <= p_now and d.source not in ('test', 'event', 'admin') and d.twitch_id not like 'probe-%';

  -- ===== Streamen =====
  select * into r from _s order by s limit 1;
  if found then
    perform log_put(1, null, jsonb_build_array(jsonb_build_array('Started at', to_char(log_z(r.s), 'HH24:MI')),
      jsonb_build_array('Duration', case when not r.live then log_dur(r.e - r.s) end),
      jsonb_build_array('Peak viewers', (select max(peak) from stream_stats where stream_id = any (r.ids)))));
    perform log_unlock(1, 1, greatest(r.s, y0));
  end if;
  select count(*) into a from _s;
  select trim(to_char(d, 'Month')) || ' · ' || count(*) into t from _s group by to_char(d, 'Month') order by count(*) desc limit 1;
  perform log_set(2, a, p_now, null, jsonb_build_array(jsonb_build_array('Busiest month', t)));
  select sum(extract(epoch from least(e, y1) - greatest(s, y0))) / 3600, avg(extract(epoch from e - s)) into a, b from _s;
  perform log_set(3, a, p_now, floor(coalesce(a, 0)) || ' h', jsonb_build_array(jsonb_build_array('Average stream', log_dur(make_interval(secs => b)))));
  select count(distinct d), trim(to_char(min(d), 'Month')) into a, t from _s group by date_trunc('month', d) order by 1 desc limit 1;
  select count(distinct d) into b from _s where date_trunc('month', d) = date_trunc('month', log_z(p_now));
  perform log_set(4, a, p_now, 'Best ' || coalesce(a, 0) || ' days', jsonb_build_array(jsonb_build_array('Best month', t), jsonb_build_array('This month', b || ' days')));
  select extract(epoch from e - s) / 3600, log_dur(e - s) || '|' || log_day(s) into a, t from _s order by e - s desc limit 1;
  perform log_set(5, a, p_now, 'Best ' || coalesce(split_part(t, '|', 1), '0:00 h'), jsonb_build_array(jsonb_build_array('Longest stream', split_part(t, '|', 2))));
  -- über Mitternacht (Start am Vortag oder genau in den neuen Tag hinein)
  select count(*), max(to_char(log_z(e), 'HH24:MI')) into a, t from _s where log_z(e)::date > log_z(s)::date;
  perform log_put(6, null, jsonb_build_array(jsonb_build_array('Times so far', nullif(a, 0)), jsonb_build_array('Latest end', t)));
  if a > 0 then perform log_unlock(6, 1, p_now); end if;
  -- Frühstart: zwischen 4 und 8 Uhr (0 bis 4 Uhr gehört noch zur Nacht)
  select to_char(min(log_z(s)::time), 'HH24:MI') into t from _s where s >= y0 and log_z(s)::time >= '04:00';
  perform log_put(7, null, jsonb_build_array(jsonb_build_array('Earliest start', t)));
  if t < '08:00' then perform log_unlock(7, 1, p_now); end if;
  -- jedes Wochenende eines Monats (Samstag gehört zum Monat)
  for r in select m::date m, count(*) total, count(*) filter (where exists (select 1 from _s where d in (sa::date, sa::date + 1))) hit
             from generate_series('2027-01-01'::timestamp, '2027-12-01', '1 month') m,
                  generate_series(m, m + interval '1 month - 1 day', '1 day') sa where extract(isodow from sa) = 6 group by m order by 3 desc, m loop
    perform log_put(8, null, jsonb_build_array(jsonb_build_array('Month', trim(to_char(r.m, 'Month')) || ' 2027'), jsonb_build_array('Weekends', r.hit || ' / ' || r.total)));
    exit;  -- nur der beste Monat wird angezeigt
  end loop;
  for r in select m::date m from generate_series('2027-01-01'::timestamp, '2027-12-01', '1 month') m
            where not exists (select 1 from generate_series(m, m + interval '1 month - 1 day', '1 day') sa
                               where extract(isodow from sa) = 6 and not exists (select 1 from _s where d in (sa::date, sa::date + 1))) loop
    perform log_unlock(8, 1, p_now);
  end loop;
  -- Jahreszeiten: Frühling Mrz-Mai, Sommer Jun-Aug, Herbst Sep-Nov, Winter Dez-Feb
  v := '[]'; b := 0;
  for i in 1..4 loop
    select count(*) into a from _s where case extract(month from d)::int when 3 then 1 when 4 then 1 when 5 then 1 when 6 then 2 when 7 then 2 when 8 then 2
                                              when 9 then 3 when 10 then 3 when 11 then 3 else 4 end = i;
    v := v || to_jsonb(a || ' / 10');
    if a >= 10 then perform log_unlock(10, i, p_now); b := b + 1; end if;
  end loop;
  perform log_put(10, b || ' / 4', '[]', v || to_jsonb(b || ' / 4'));
  if b = 4 then perform log_unlock(10, 5, p_now); end if;
  -- Kanal-Jahrestag 21. Juli (Kanal seit 2020)
  perform log_put(12, null, jsonb_build_array(jsonb_build_array('Channel age', '7 years')));
  if exists (select 1 from _s where s < '2027-07-22 00:00+02' and e >= '2027-07-21 00:00+02') then perform log_unlock(12, 1, p_now); end if;

  -- ===== Community =====
  select count(distinct who_id) into a from log_events where kind = 'follow' and at >= y0 and at < y1 and at <= p_now;
  select '+' || count(distinct who_id) || ' · ' || log_day(min(at)) into t from log_events where kind = 'follow' and at >= y0 and at < y1 and at <= p_now group by log_z(at)::date order by count(distinct who_id) desc limit 1;
  perform log_set(14, a, p_now, null, jsonb_build_array(jsonb_build_array('Best day', t)));
  -- verschiedene Leute im Chat während eines Streams
  select count(distinct sv.twitch_id), log_day(min(s.s)) into a, t from _s s join stream_viewers sv on sv.stream_id = any (s.ids) where not log_bot(sv.login) group by s.nr order by 1 desc limit 1;
  perform log_set(15, a, p_now, 'Record ' || coalesce(a, 0), jsonb_build_array(jsonb_build_array('Record set', t)));
  select x.peak, log_day(x.peak_at) || ' · ' || to_char(log_z(x.peak_at), 'HH24:MI') into a, t from stream_stats x join _s s on x.stream_id = any (s.ids) where x.peak_at >= y0 order by x.peak desc, x.peak_at limit 1;
  perform log_set(16, a, p_now, 'Peak ' || coalesce(a, 0), jsonb_build_array(jsonb_build_array('Peak at', t)));
  select * into r from log_events where kind = 'raid_in' and at >= y0 and at < y1 order by at limit 1;
  if found then
    perform log_put(17, null, jsonb_build_array(jsonb_build_array('Raid by', r.who), jsonb_build_array('Crew', r.amount)));
    perform log_unlock(17, 1, r.at);
  end if;
  select count(*) into b from log_events where kind = 'raid_in' and at >= y0 and at < y1;
  select amount, who into a, t from log_events where kind = 'raid_in' and at >= y0 and at < y1 order by amount desc, at limit 1;
  perform log_set(18, a, p_now, 'Best ' || coalesce(a, 0), jsonb_build_array(jsonb_build_array('Raids received', b), jsonb_build_array('Biggest by', t)));
  select count(*) into a from log_events where kind = 'raid_out' and at >= y0 and at < y1;
  select max(who) || ' · ' || count(*) || 'x' into t from log_events where kind = 'raid_out' and at >= y0 and at < y1 group by who_id order by count(*) desc limit 1;
  perform log_set(19, a, p_now, null, jsonb_build_array(jsonb_build_array('Most raided', t)));
  select count(*) into a from log_events where kind = 'sub' and at >= y0 and at < y1;
  perform log_set(20, a, p_now);
  select max(amount), sum(amount) into a, b from log_events where kind = 'gift' and at >= y0 and at < y1;
  select max(who) into t from log_events where kind = 'gift' and who_id is not null and at >= y0 and at < y1 group by who_id order by sum(amount) desc limit 1;
  perform log_set(21, a, p_now, 'Best ' || coalesce(a, 0), jsonb_build_array(jsonb_build_array('Gifted in total', b), jsonb_build_array('Top gifter', t)));
  select sum(amount), max(amount) into a, b from log_events where kind = 'bits' and at >= y0 and at < y1;
  perform log_set(22, a, p_now);
  perform log_put(23, null, jsonb_build_array(jsonb_build_array('Biggest cheer', log_num(b))));
  if b >= 1000 then perform log_unlock(23, 1, p_now); end if;
  select sum(y.chat_messages) into a from viewer_stats_year y join viewers w using (twitch_id) where y.year = 2027 and y.twitch_id not like 'probe-%' and not log_bot(w.login);
  select w.display_name into t from viewer_stats_year y join viewers w using (twitch_id)
    where y.year = 2027 and y.chat_messages > 0 and y.twitch_id not like 'probe-%' and not log_bot(w.login)
      and w.twitch_id is distinct from (select value ->> 'id' from internal where key = 'broadcaster') order by y.chat_messages desc limit 1;
  perform log_set(24, a, p_now, null, jsonb_build_array(jsonb_build_array('Top chatter', t)));
  select sum(x.chat), log_day(min(s.s)) into a, t from _s s join stream_stats x on x.stream_id = any (s.ids) group by s.nr order by 1 desc limit 1;
  perform log_set(25, a, p_now, 'Best ' || log_num(coalesce(a, 0)), jsonb_build_array(jsonb_build_array('Best stream', t)));
  select count(*) into a from viewer_stats q join viewers w using (twitch_id) where q.first_chat_at >= y0 and q.first_chat_at < y1 and q.twitch_id not like 'probe-%' and not log_bot(w.login);
  select w.display_name into t from viewer_stats q join viewers w using (twitch_id) where q.first_chat_at >= y0 and q.first_chat_at < y1 and q.twitch_id not like 'probe-%' and not log_bot(w.login) order by q.first_chat_at desc limit 1;
  perform log_set(26, a, p_now, null, jsonb_build_array(jsonb_build_array('Latest', t)));
  select count(*) filter (where y.streams >= 50) into a from viewer_stats_year y join viewers w using (twitch_id)
    where y.year = 2027 and y.twitch_id not like 'probe-%' and not log_bot(w.login) and w.twitch_id is distinct from (select value ->> 'id' from internal where key = 'broadcaster');
  select w.display_name || ' · ' || y.streams into t from viewer_stats_year y join viewers w using (twitch_id)
    where y.year = 2027 and y.streams between 1 and 49 and y.twitch_id not like 'probe-%' and not log_bot(w.login)
      and w.twitch_id is distinct from (select value ->> 'id' from internal where key = 'broadcaster') order by y.streams desc, y.watch_minutes desc limit 1;
  perform log_set(27, a, p_now, null, jsonb_build_array(jsonb_build_array('Closest', t)));
  select max(amount), count(distinct who_id) into a, b from log_events where kind = 'hype' and at >= y0 and at < y1;
  perform log_set(28, a, p_now, 'Best level ' || coalesce(a, 0), jsonb_build_array(jsonb_build_array('Hype Trains', nullif(b, 0))));
  select count(*) into a from _s s where exists (select 1 from stream_stats x where x.stream_id = any (s.ids) and x.shared);
  perform log_set(29, a, p_now);
  select sum(amount) into a from log_events where kind = 'points' and at >= y0 and at < y1;
  select max(who) into t from log_events where kind = 'points' and at >= y0 and at < y1 group by who_id order by sum(amount) desc limit 1;
  perform log_set(30, a, p_now, null, jsonb_build_array(jsonb_build_array('Top reward', t)));
  select max(x.vips) into a from stream_stats x join _s s on x.stream_id = any (s.ids);
  perform log_set(61, a, p_now, 'Best ' || coalesce(a, 0));

  -- ===== Karten =====
  b := 0;
  for i in 1..4 loop
    select min(at) into f from _d where tier = i;
    if f is not null then perform log_unlock(31, i, f); b := b + 1; end if;
  end loop;
  select w.display_name into t from _d join viewers w using (twitch_id) where tier = 4 order by _d.at limit 1;
  perform log_put(31, b || ' / 4', jsonb_build_array(jsonb_build_array('First Legendary by', t)));
  select count(*) into a from _d;
  perform log_set(32, a, p_now);
  select count(*), log_day(min(s.s)) into a, t from _d join _s s on _d.stream_id = any (s.ids) group by s.nr order by 1 desc limit 1;
  perform log_set(33, a, p_now, 'Best ' || coalesce(a, 0), jsonb_build_array(jsonb_build_array('Best stream', t)));
  select count(*) into a from _d where bumped;
  select w.display_name into t from _d join viewers w using (twitch_id) where bumped order by _d.at limit 1;
  perform log_set(35, a, p_now, null, jsonb_build_array(jsonb_build_array('First lucky one', t)));
  select count(*) into a from _d where source = 'upgrade';
  select max(w.display_name) into t from _d join viewers w using (twitch_id) where source = 'upgrade' group by twitch_id order by count(*) desc limit 1;
  perform log_set(36, a, p_now, null, jsonb_build_array(jsonb_build_array('Top forger', t)));
  select log_day(min(s.s)) into t from _d join _s s on _d.stream_id = any (s.ids) where tier between 1 and 4 group by s.nr having count(distinct tier) = 4 order by min(s.s) limit 1;
  perform log_put(37, null, jsonb_build_array(jsonb_build_array('Stream', t)));
  if t is not null then perform log_unlock(37, 1, p_now); end if;
  select count(*) into a from (select c.twitch_id from collection c join cards k on k.id = c.card_id where k.drawable and not k.secret and k.tier <= 4 and c.count > 0 and c.twitch_id not like 'probe-%'
    group by c.twitch_id having count(*) >= (select count(*) from cards where drawable and not secret and tier <= 4)) x;
  if a > 0 and not exists (select 1 from log_unlocks where n = 39) then
    -- Name des ersten kompletten Sets festhalten
    insert into log_events (kind, who, at) select 'fullset', w.display_name, p_now from viewers w where w.twitch_id = (
      select c.twitch_id from collection c join cards k on k.id = c.card_id where k.drawable and not k.secret and k.tier <= 4 and c.count > 0 and c.twitch_id not like 'probe-%'
       group by c.twitch_id having count(*) >= (select count(*) from cards where drawable and not secret and tier <= 4) order by max(c.first_at) limit 1);
  end if;
  perform log_set(39, a, p_now, null, jsonb_build_array(jsonb_build_array('First full set', (select who from log_events where kind = 'fullset' order by at limit 1))));
  b := 0;
  for i in 1..3 loop
    select min(at) into f from _d where card_id = (array['daedal-junior-4', 'mini-daedal-4', 'mini-daedaline-4'])[i];
    if f is not null then perform log_unlock(42, i, f); b := b + 1; end if;
  end loop;
  perform log_put(42, b || ' / 3 kids');
  if b = 3 then perform log_unlock(42, 4, p_now); end if;
  perform log_put(45, '0 / 12');  -- zählt, sobald das Dreizack-Widget angebunden ist
  -- Feiertage: Ostern (Karfreitag bis Ostermontag), Sommerferien (Kanton Zürich), Halloween, Weihnachten (24. bis 26.)
  v := '[]'; b := 0;
  for i in 1..4 loop
    if exists (select 1 from _s where log_z(e)::date >= hol[i][1] and log_z(s)::date <= hol[i][2]) then
      perform log_unlock(46, i, p_now); b := b + 1;
      select count(*) into a from _d where log_z(at)::date between hol[i][1] and hol[i][2];
      v := v || to_jsonb(log_num(a));
    else v := v || 'null'::jsonb; end if;
  end loop;
  perform log_put(46, b || ' / 4', '[]', v);
  -- Streams in Folge mit einem Mod von Anfang bis Ende (eine verpasste Messung ist erlaubt)
  a := 0; b := 0; t := null;
  for r in select s.nr, (select sum(mod_ticks) from stream_stats where stream_id = any (s.ids)) total,
                  (select max(q.m) from (select sum(mod_ticks) m from stream_viewers where stream_id = any (s.ids) and not log_bot(login) group by twitch_id) q) best
             from _s s where not s.live order by s.s loop
    if coalesce(r.total, 0) >= 2 and r.best >= r.total - 1 then b := b + 1; a := greatest(a, b); else b := 0; end if;
  end loop;
  select max(sv.name) into t from stream_viewers sv join _s s on sv.stream_id = any (s.ids) where not log_bot(sv.login) and sv.mod_ticks > 0 group by sv.twitch_id order by sum(sv.mod_ticks) desc limit 1;
  perform log_set(59, a, p_now, 'Best ' || a, jsonb_build_array(jsonb_build_array('Longest watch', t)));

  perform log_eval_secret(p_now);
end $$;

-- ---------- Erfassung (nur Server) ----------
create or replace function public.log_event(p_kind text, p_amount int default 1, p_who_id text default null, p_who text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_who_id like 'probe-%' then return; end if;   -- Generalprobe zählt nicht
  insert into log_events (kind, amount, who_id, who, stream_id)
  values (p_kind, p_amount, p_who_id, p_who, (select id from streams where ended_at is null order by started_at desc limit 1));
end $$;

create or replace function public.log_shared() returns void language sql security definer set search_path = public as $$
  insert into stream_stats (stream_id, shared) select id, true from streams where ended_at is null and id not like 'probe-%' order by started_at desc limit 1
  on conflict (stream_id) do update set shared = true where not stream_stats.shared;
$$;

-- Alle 5 Minuten: Zuschauerzahl + Leute im Chat. p_people: [{"id","login","name","mod","vip"}]
create or replace function public.log_tick(p_stream_id text, p_viewers int, p_people jsonb, p_mods_known boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into stream_stats as x (stream_id, peak, peak_at, vips, mod_ticks)
  values (p_stream_id, p_viewers, now(), (select count(*) from jsonb_array_elements(p_people) p where (p ->> 'vip')::boolean), p_mods_known::int)
  on conflict (stream_id) do update
    set peak_at = case when excluded.peak > x.peak or x.peak_at is null then excluded.peak_at else x.peak_at end,
        peak = greatest(x.peak, excluded.peak), vips = greatest(x.vips, excluded.vips), mod_ticks = x.mod_ticks + excluded.mod_ticks;
  insert into stream_counts (stream_id, viewers) values (p_stream_id, p_viewers) on conflict do nothing;
  insert into stream_viewers as v (stream_id, twitch_id, login, name, mod_ticks)
  select p_stream_id, p ->> 'id', p ->> 'login', p ->> 'name', coalesce((p ->> 'mod')::boolean, false)::int from jsonb_array_elements(p_people) p
  on conflict (stream_id, twitch_id) do update set mod_ticks = v.mod_ticks + excluded.mod_ticks;
end $$;

-- Chat zählt zusätzlich pro Stream, und wer zum ersten Mal schreibt, wird gemerkt
create or replace function public.count_chat(p_twitch_id text, p_login text, p_display text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform upsert_viewer(p_twitch_id, p_login, p_display);
  insert into viewer_stats (twitch_id, chat_messages, first_chat_at) values (p_twitch_id, 1, now())
  on conflict (twitch_id) do update set chat_messages = viewer_stats.chat_messages + 1,
    first_chat_at = coalesce(viewer_stats.first_chat_at, now()), updated_at = now();
  perform add_year(p_twitch_id, p_login, p_display, 'chat_messages', 1);
  if p_twitch_id not like 'probe-%' and not log_bot(p_login) then
    insert into stream_stats (stream_id, chat) select id, 1 from streams where ended_at is null and id not like 'probe-%' order by started_at desc limit 1
    on conflict (stream_id) do update set chat = stream_stats.chat + 1;
  end if;
end $$;

-- Mod-Befehle fürs Logbuch. Jeder Befehl wirkt nur einmal. Rückgabe: true = etwas freigeschaltet
create or replace function public.log_command(p_text text, p_who text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_n int; v_new int;
begin
  if now() < log_open_at() then return false; end if;
  select n into v_n from log_commands where cmd = split_part(lower(trim(p_text)), ' ', 1);
  if v_n is null then return false; end if;
  insert into log_unlocks (n, k) values (v_n, 1) on conflict do nothing;
  get diagnostics v_new = row_count;
  if v_new = 1 then insert into log_events (kind, who_id, who) values ('command', v_n::text, p_who); end if;
  return v_new = 1;
end $$;

-- ---------- Öffentlich ----------
-- Karten werden erst gezeigt, wenn Daedal sein Logbuch zum ersten Mal geöffnet hat (A/62)
create or replace function public.log_released() returns boolean language sql stable security definer set search_path = public as $$
  select now() >= log_open_at() and exists (select 1 from log_unlocks where n = 62);
$$;

create or replace function public.logbook()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_rel boolean := log_released();
begin
  if now() < log_open_at() then return jsonb_build_object('open', false); end if;
  return jsonb_build_object('open', true, 'started', v_rel,
    'secrets_left', (select count(*) from log_defs d where secret and not (v_rel and exists (select 1 from log_unlocks u where u.n = d.n))),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('n', d.n, 'chapter', d.chapter, 'name', d.name, 'sub', d.sub, 'de', d.de, 'kind', d.kind,
          'goals', d.goals, 'unit', d.unit, 'secret', d.secret, 'soon', d.soon, 'prog', s.prog, 'extra', coalesce(s.extra, '[]'), 'parts', coalesce(s.parts, '[]'),
          'unlocked', case when v_rel and not d.soon then (select coalesce(jsonb_object_agg(u.k, u.at), '{}') from log_unlocks u where u.n = d.n) else '{}'::jsonb end) order by d.n), '[]')
        from log_defs d left join log_state s on s.n = d.n
       where not d.secret or (v_rel and exists (select 1 from log_unlocks u where u.n = d.n))));
end $$;

create or replace function public.logbook_image(p_n int)
returns text language sql stable security definer set search_path = public as $$
  select i.data from log_images i where i.n = p_n and log_released() and exists (select 1 from log_unlocks u where u.n = p_n);
$$;

-- Vom Browser beim Öffnen aufgerufen. Wirkt nur für das Kanal-Konto, während der Stream läuft.
create or replace function public.logbook_opened()
returns boolean language plpgsql security definer set search_path = public as $$
declare v_new int;
begin
  if now() < log_open_at() or auth.uid() is null then return false; end if;
  if not exists (select 1 from viewers v join internal i on i.key = 'broadcaster' and i.value ->> 'id' = v.twitch_id where v.user_id = auth.uid()) then return false; end if;
  if not exists (select 1 from streams where ended_at is null and id not like 'probe-%') then return false; end if;
  insert into log_unlocks (n, k) select 62, 1 where exists (select 1 from log_defs where n = 62) on conflict do nothing;
  get diagnostics v_new = row_count;
  return v_new = 1;
end $$;

-- alles ausser den drei öffentlichen Funktionen nur für den Server
revoke execute on function public.log_y0, public.log_y1, public.log_open_at, public.log_z, public.log_day, public.log_num, public.log_dur, public.log_bot,
  public.log_sessions, public.log_unlock, public.log_put, public.log_set, public.log_eval_secret, public.log_eval, public.log_event, public.log_shared,
  public.log_tick, public.log_command, public.log_released, public.count_chat from public, anon, authenticated;
revoke execute on function public.logbook, public.logbook_image, public.logbook_opened from public;
grant execute on function public.logbook, public.logbook_image to anon, authenticated;
grant execute on function public.logbook_opened to authenticated;
grant execute on function public.log_eval, public.log_event, public.log_shared, public.log_tick, public.log_command, public.count_chat to service_role;
grant all on public.log_defs, public.log_state, public.log_unlocks, public.log_images, public.log_commands, public.log_events,
  public.stream_stats, public.stream_counts, public.stream_viewers to service_role;

