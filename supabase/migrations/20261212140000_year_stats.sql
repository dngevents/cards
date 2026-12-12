-- Jahreswerte für Auszeichnungen ("Chatter of the Year", "Subber of the Year" ...)
alter table public.viewer_stats_year
  add column if not exists chat_messages int not null default 0,
  add column if not exists bits          int not null default 0,
  add column if not exists subs_gifted   int not null default 0,
  add column if not exists subs          int not null default 0,   -- eigene Subs/Resubs im Jahr
  add column if not exists raids         int not null default 0,
  add column if not exists streams       int not null default 0;

-- Ein Wert im Jahres-Topf erhöhen
create or replace function public.add_year(p_twitch_id text, p_login text, p_display text, p_field text, p_n int default 1)
returns void language plpgsql security definer set search_path = public as $$
declare v_year int := extract(year from now() at time zone 'Europe/Zurich');
begin
  if p_field not in ('chat_messages','bits','subs_gifted','subs','raids','streams') then raise exception 'unbekanntes Feld %', p_field; end if;
  perform upsert_viewer(p_twitch_id, p_login, p_display);
  insert into viewer_stats_year (twitch_id, year) values (p_twitch_id, v_year) on conflict do nothing;
  execute format('update viewer_stats_year set %I = %I + $1 where twitch_id = $2 and year = $3', p_field, p_field)
    using p_n, p_twitch_id, v_year;
end $$;
revoke execute on function public.add_year from public, anon, authenticated;

-- Chat zählt jetzt auch im Jahres-Topf (Befehle mit "!" filtert schon die Edge Function aus)
create or replace function public.count_chat(p_twitch_id text, p_login text, p_display text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform upsert_viewer(p_twitch_id, p_login, p_display);
  insert into viewer_stats (twitch_id, chat_messages) values (p_twitch_id, 1)
  on conflict (twitch_id) do update set chat_messages = viewer_stats.chat_messages + 1, updated_at = now();
  perform add_year(p_twitch_id, p_login, p_display, 'chat_messages', 1);
end $$;

-- Streams pro Jahr mitzählen
create or replace function public.add_watchtime(p_chatters jsonb, p_minutes int, p_stream_id text)
returns int language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0; v_new boolean;
        v_year int := extract(year from now() at time zone 'Europe/Zurich');
begin
  for r in select * from jsonb_array_elements(p_chatters) loop
    perform upsert_viewer(r ->> 'id', r ->> 'login', r ->> 'name');
    select coalesce((select last_stream_id is distinct from p_stream_id from viewer_stats where twitch_id = r ->> 'id'), true) into v_new;
    insert into viewer_stats (twitch_id, watch_minutes, streams_watched, last_stream_id)
    values (r ->> 'id', p_minutes, 1, p_stream_id)
    on conflict (twitch_id) do update
      set watch_minutes   = viewer_stats.watch_minutes + p_minutes,
          streams_watched = viewer_stats.streams_watched
                            + case when viewer_stats.last_stream_id is distinct from p_stream_id then 1 else 0 end,
          last_stream_id  = p_stream_id,
          updated_at      = now();
    insert into viewer_stats_year (twitch_id, year, watch_minutes, streams) values (r ->> 'id', v_year, p_minutes, case when v_new then 1 else 0 end)
    on conflict (twitch_id, year) do update set watch_minutes = viewer_stats_year.watch_minutes + p_minutes,
                                                streams = viewer_stats_year.streams + case when v_new then 1 else 0 end;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.add_watchtime from public, anon, authenticated;
grant all on public.viewer_stats_year to service_role;
