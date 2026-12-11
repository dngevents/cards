-- Daedal Cards: Grundgerüst (Phase 1)
-- Stufen: 1 Common, 2 Rare, 3 Epic, 4 Legendary, 5 Unique/Secret

create table public.persons (
  id            text primary key,              -- z. B. 'giin', 'homer'
  nr            int,
  name          text not null,
  subtitle      text,
  twitch_login  text,                          -- für echte Werte auf der Karte
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

create table public.cards (
  id         text primary key,                 -- z. B. 'homer-4'
  person_id  text references public.persons(id) on delete cascade,
  tier       smallint not null check (tier between 1 and 5),
  title      text,                             -- nur für Spezialkarten ohne Person
  subtitle   text,
  image      text,                             -- Pfad relativ zur Website, z. B. img/cards/homer-4.jpg
  set_code   text not null default 'atlantis-2027',
  secret     boolean not null default false,   -- geheime Karten: unsichtbar bis gezogen
  drawable   boolean not null default true,    -- false = nur über Events/Achievements
  created_at timestamptz not null default now()
);
create index on public.cards (tier) where drawable;

create table public.viewers (
  twitch_id    text primary key,
  login        text,
  display_name text,
  avatar_url   text,
  user_id      uuid unique references auth.users(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index on public.viewers (lower(login));

create table public.collection (
  twitch_id text not null references public.viewers(twitch_id) on delete cascade,
  card_id   text not null references public.cards(id) on delete cascade,
  count     int  not null default 1 check (count >= 0),
  first_at  timestamptz not null default now(),
  primary key (twitch_id, card_id)
);

create table public.streams (
  id         text primary key,                 -- Twitch-Stream-ID
  started_at timestamptz not null default now(),
  ended_at   timestamptz
);

create table public.draws (
  id         bigserial primary key,
  twitch_id  text not null references public.viewers(twitch_id) on delete cascade,
  card_id    text not null references public.cards(id),
  source     text not null,                    -- channel_points | bits | subs | upgrade | event | admin
  paid_tier  smallint,
  bumped     boolean not null default false,   -- 5 %-Glück: eine Stufe höher
  is_new     boolean not null default false,
  stream_id  text,
  created_at timestamptz not null default now(),
  shown_at   timestamptz                       -- vom OBS-Overlay angezeigt
);
create index on public.draws (created_at desc);
create index on public.draws (shown_at) where shown_at is null;

create table public.stream_limits (
  stream_id text not null,
  twitch_id text not null,
  tier      smallint not null,
  used      int not null default 0,
  primary key (stream_id, twitch_id, tier)
);

create table public.viewer_stats (
  twitch_id       text primary key references public.viewers(twitch_id) on delete cascade,
  watch_minutes   int not null default 0,
  chat_messages   int not null default 0,
  streams_watched int not null default 0,
  follower_since  timestamptz,
  sub_months      int not null default 0,
  raids_joined    int not null default 0,
  last_stream_id  text,
  updated_at      timestamptz not null default now()
);

create table public.settings (
  key   text primary key,
  value jsonb not null
);
insert into public.settings (key, value) values
  ('limits',   '{"1": 10, "2": 5}'),               -- pro Zuschauer und Stream (Kanalpunkte)
  ('bump_chance', '0.05'),
  ('upgrade_cost', '5');

-- ---------- Hilfsfunktionen ----------

create or replace function public.upsert_viewer(p_twitch_id text, p_login text, p_display text, p_avatar text default null)
returns void language sql security definer set search_path = public as $$
  insert into viewers (twitch_id, login, display_name, avatar_url)
  values (p_twitch_id, lower(p_login), coalesce(p_display, p_login), p_avatar)
  on conflict (twitch_id) do update
    set login = coalesce(excluded.login, viewers.login),
        display_name = coalesce(excluded.display_name, viewers.display_name),
        avatar_url = coalesce(excluded.avatar_url, viewers.avatar_url);
$$;

-- Eine Karte einer Stufe zufällig vergeben (ohne Limit-Prüfung)
create or replace function public.give_random_card(p_twitch_id text, p_tier smallint, p_source text,
                                                    p_paid_tier smallint, p_bumped boolean, p_stream_id text)
returns public.draws language plpgsql security definer set search_path = public as $$
declare
  v_card text;
  v_new  boolean;
  v_draw draws;
begin
  select id into v_card from cards
   where tier = p_tier and drawable and not secret
   order by random() limit 1;
  if v_card is null then
    raise exception 'Keine ziehbare Karte in Stufe %', p_tier;
  end if;

  insert into collection (twitch_id, card_id, count) values (p_twitch_id, v_card, 1)
  on conflict (twitch_id, card_id) do update set count = collection.count + 1
  returning (xmax = 0) into v_new;

  insert into draws (twitch_id, card_id, source, paid_tier, bumped, is_new, stream_id)
  values (p_twitch_id, v_card, p_source, p_paid_tier, p_bumped, v_new, p_stream_id)
  returning * into v_draw;
  return v_draw;
end $$;

-- Ziehung aus dem Stream (Kanalpunkte / Bits / Subs). Nur Server (service_role).
-- Rückgabe: draws-Zeile, oder null wenn das Limit erreicht ist.
create or replace function public.draw_card(p_twitch_id text, p_login text, p_display text,
                                            p_paid_tier smallint, p_source text, p_stream_id text default null)
returns public.draws language plpgsql security definer set search_path = public as $$
declare
  v_limit int;
  v_used  int;
  v_tier  smallint := p_paid_tier;
  v_bump  boolean := false;
  v_chance numeric;
begin
  perform upsert_viewer(p_twitch_id, p_login, p_display);

  if p_source = 'channel_points' then
    select (value ->> p_paid_tier::text)::int into v_limit from settings where key = 'limits';
    if v_limit is not null then
      insert into stream_limits (stream_id, twitch_id, tier, used)
      values (coalesce(p_stream_id, 'offline'), p_twitch_id, p_paid_tier, 1)
      on conflict (stream_id, twitch_id, tier) do update set used = stream_limits.used + 1
      returning used into v_used;
      if v_used > v_limit then
        update stream_limits set used = used - 1
         where stream_id = coalesce(p_stream_id, 'offline') and twitch_id = p_twitch_id and tier = p_paid_tier;
        return null;
      end if;
    end if;
  end if;

  select value::text::numeric into v_chance from settings where key = 'bump_chance';
  if v_tier < 4 and random() < coalesce(v_chance, 0.05) then
    v_tier := v_tier + 1;
    v_bump := true;
  end if;

  return give_random_card(p_twitch_id, v_tier, p_source, p_paid_tier, v_bump, p_stream_id);
end $$;

-- Aufwerten: 5 Doppelte einer Stufe -> 1 zufällige Karte der nächsten Stufe.
-- Die erste Karte jeder Person bleibt immer erhalten. Aufruf von der Website (eingeloggt).
create or replace function public.upgrade(p_tier smallint)
returns public.draws language plpgsql security definer set search_path = public as $$
declare
  v_twitch text;
  v_cost   int;
  v_dupes  int;
  v_left   int;
  r        record;
  v_take   int;
begin
  if p_tier not between 1 and 3 then
    raise exception 'Diese Stufe kann nicht aufgewertet werden';
  end if;
  select twitch_id into v_twitch from viewers where user_id = auth.uid();
  if v_twitch is null then
    raise exception 'Nicht eingeloggt';
  end if;
  select coalesce(value::text::int, 5) into v_cost from settings where key = 'upgrade_cost';

  -- Sperre gegen Doppelklick
  perform 1 from collection where twitch_id = v_twitch for update;

  select coalesce(sum(c.count - 1), 0) into v_dupes
    from collection c join cards k on k.id = c.card_id
   where c.twitch_id = v_twitch and k.tier = p_tier and c.count > 1;
  if v_dupes < v_cost then
    raise exception 'Zu wenig Doppelte (% von %)', v_dupes, v_cost;
  end if;

  v_left := v_cost;
  for r in select c.card_id, c.count from collection c join cards k on k.id = c.card_id
            where c.twitch_id = v_twitch and k.tier = p_tier and c.count > 1
            order by c.count desc, c.card_id loop
    exit when v_left = 0;
    v_take := least(r.count - 1, v_left);
    update collection set count = count - v_take where twitch_id = v_twitch and card_id = r.card_id;
    v_left := v_left - v_take;
  end loop;

  return give_random_card(v_twitch, (p_tier + 1)::smallint, 'upgrade', p_tier, false, null);
end $$;

-- Geheime/Event-Karte gezielt vergeben (z. B. "Gemeinsam ins Jahr"). Nur Server.
create or replace function public.give_card(p_twitch_id text, p_login text, p_display text, p_card_id text, p_source text default 'event')
returns public.draws language plpgsql security definer set search_path = public as $$
declare v_new boolean; v_draw draws;
begin
  perform upsert_viewer(p_twitch_id, p_login, p_display);
  insert into collection (twitch_id, card_id, count) values (p_twitch_id, p_card_id, 1)
  on conflict (twitch_id, card_id) do nothing
  returning true into v_new;
  if v_new is null then return null; end if;   -- schon vorhanden
  insert into draws (twitch_id, card_id, source, is_new) values (p_twitch_id, p_card_id, p_source, true)
  returning * into v_draw;
  return v_draw;
end $$;

-- ---------- Twitch-Login mit Zuschauer verknüpfen ----------

create or replace function public.link_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  m jsonb := new.raw_user_meta_data;
  v_id text := coalesce(m ->> 'provider_id', m ->> 'sub');
begin
  if v_id is null then return new; end if;
  insert into viewers (twitch_id, login, display_name, avatar_url, user_id)
  values (v_id,
          lower(coalesce(m ->> 'slug', m ->> 'nickname', m ->> 'name')),
          coalesce(m ->> 'nickname', m ->> 'name', m ->> 'full_name'),
          coalesce(m ->> 'avatar_url', m ->> 'picture'),
          new.id)
  on conflict (twitch_id) do update
    set user_id = excluded.user_id,
        login = coalesce(excluded.login, viewers.login),
        display_name = coalesce(excluded.display_name, viewers.display_name),
        avatar_url = coalesce(excluded.avatar_url, viewers.avatar_url);
  return new;
end $$;

create trigger on_auth_user_linked
  after insert or update of raw_user_meta_data on auth.users
  for each row execute function public.link_auth_user();

-- ---------- Lesbare Ansichten ----------

create or replace view public.leaderboard with (security_invoker = true) as
select v.twitch_id, v.login, v.display_name, v.avatar_url,
       count(*) filter (where c.count > 0) as unique_cards,
       coalesce(sum(c.count), 0) as total_cards,
       coalesce(sum(case k.tier when 1 then 1 when 2 then 3 when 3 then 10 when 4 then 25 else 50 end)
                filter (where c.count > 0), 0) as score
  from viewers v
  join collection c on c.twitch_id = v.twitch_id
  join cards k on k.id = c.card_id
 group by v.twitch_id;

-- ---------- Rechte (RLS) ----------

alter table public.persons       enable row level security;
alter table public.cards         enable row level security;
alter table public.viewers       enable row level security;
alter table public.collection    enable row level security;
alter table public.streams       enable row level security;
alter table public.draws         enable row level security;
alter table public.stream_limits enable row level security;
alter table public.viewer_stats  enable row level security;
alter table public.settings      enable row level security;

create policy "persons lesbar"    on public.persons      for select using (true);
create policy "cards lesbar"      on public.cards        for select using (
  not secret or exists (select 1 from public.collection c join public.viewers v on v.twitch_id = c.twitch_id
                         where c.card_id = cards.id and v.user_id = auth.uid()));
create policy "viewers lesbar"    on public.viewers      for select using (true);
create policy "collection lesbar" on public.collection   for select using (true);
create policy "draws lesbar"      on public.draws        for select using (true);
create policy "stats lesbar"      on public.viewer_stats for select using (true);
create policy "settings lesbar"   on public.settings     for select using (true);

grant usage on schema public to anon, authenticated;
grant select on public.persons, public.cards, public.viewers, public.collection, public.draws,
                public.viewer_stats, public.settings, public.leaderboard to anon, authenticated;
revoke execute on function public.draw_card, public.give_card, public.give_random_card, public.upsert_viewer
  from public, anon, authenticated;
revoke execute on function public.upgrade from public, anon;
grant execute on function public.upgrade to authenticated;

alter publication supabase_realtime add table public.draws;
