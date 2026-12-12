-- Watchtime pro Jahr (zusätzlich zur Gesamt-Watchtime)
create table public.viewer_stats_year (
  twitch_id     text not null references public.viewers(twitch_id) on delete cascade,
  year          int  not null,
  watch_minutes int  not null default 0,
  primary key (twitch_id, year)
);
alter table public.viewer_stats_year enable row level security;
create policy "jahresstats lesbar" on public.viewer_stats_year for select using (true);
grant select on public.viewer_stats_year to anon, authenticated;

create or replace function public.add_watchtime(p_chatters jsonb, p_minutes int, p_stream_id text)
returns int language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
        v_year int := extract(year from now() at time zone 'Europe/Zurich');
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
    insert into viewer_stats_year (twitch_id, year, watch_minutes) values (r ->> 'id', v_year, p_minutes)
    on conflict (twitch_id, year) do update set watch_minutes = viewer_stats_year.watch_minutes + p_minutes;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.add_watchtime from public, anon, authenticated;
