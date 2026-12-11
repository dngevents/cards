-- Twitch-Anbindung: interne Tabellen (nur Server), Zähler-Funktionen, Zeitplan

create table public.internal (
  key   text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.internal enable row level security;   -- keine Policy: nur service_role
insert into public.internal (key, value) values ('cron_key', to_jsonb(gen_random_uuid()::text));

-- Chat-Nachricht zählen (+ Zuschauer anlegen)
create or replace function public.count_chat(p_twitch_id text, p_login text, p_display text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform upsert_viewer(p_twitch_id, p_login, p_display);
  insert into viewer_stats (twitch_id, chat_messages) values (p_twitch_id, 1)
  on conflict (twitch_id) do update set chat_messages = viewer_stats.chat_messages + 1, updated_at = now();
end $$;

-- Zuschauzeit für eine Liste von Chattern gutschreiben
-- p_chatters: [{"id": "...", "login": "...", "name": "..."}]
create or replace function public.add_watchtime(p_chatters jsonb, p_minutes int, p_stream_id text)
returns int language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(p_chatters) loop
    perform upsert_viewer(r ->> 'id', r ->> 'login', r ->> 'name');
    insert into viewer_stats (twitch_id, watch_minutes, streams_watched, last_stream_id)
    values (r ->> 'id', p_minutes, 1, p_stream_id)
    on conflict (twitch_id) do update
      set watch_minutes   = viewer_stats.watch_minutes + p_minutes,
          streams_watched = viewer_stats.streams_watched
                            + case when viewer_stats.last_stream_id is distinct from p_stream_id then 1 else 0 end,
          last_stream_id  = p_stream_id,
          updated_at      = now();
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.set_stat(p_twitch_id text, p_login text, p_display text,
                                           p_follower_since timestamptz default null,
                                           p_sub_months int default null,
                                           p_raid_inc int default 0)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform upsert_viewer(p_twitch_id, p_login, p_display);
  insert into viewer_stats (twitch_id, follower_since, sub_months, raids_joined)
  values (p_twitch_id, p_follower_since, coalesce(p_sub_months, 0), p_raid_inc)
  on conflict (twitch_id) do update
    set follower_since = coalesce(least(viewer_stats.follower_since, excluded.follower_since), excluded.follower_since, viewer_stats.follower_since),
        sub_months     = greatest(viewer_stats.sub_months, coalesce(p_sub_months, 0)),
        raids_joined   = viewer_stats.raids_joined + p_raid_inc,
        updated_at     = now();
end $$;

revoke execute on function public.count_chat, public.add_watchtime, public.set_stat from public, anon, authenticated;

-- Zeitplan: alle 5 Minuten Zuschauzeit erfassen (Edge Function twitch-tick)
create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.call_tick(p_mode text default 'tick')
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_key text;
begin
  select value #>> '{}' into v_key from internal where key = 'cron_key';
  perform net.http_post(
    url := 'https://jcvulsjtfpaewnfpzxgv.supabase.co/functions/v1/twitch-tick?mode=' || p_mode,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', v_key),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000);
end $$;
revoke execute on function public.call_tick from public, anon, authenticated;

select cron.schedule('twitch-tick', '*/5 * * * *', $$select public.call_tick('tick')$$);
-- Follower-Daten einmal täglich nachziehen
select cron.schedule('twitch-followers', '17 4 * * *', $$select public.call_tick('followers')$$);
-- Geheime Karte "Gemeinsam ins Jahr": Mitternacht Schweizer Zeit = 23:00 UTC am 31.12.
select cron.schedule('gemeinsam-ins-jahr', '0 23 31 12 *', $$select public.call_tick('newyear')$$);
