#!/usr/bin/env python3
"""Unsichtbare Generalprobe: spielt Twitch-Ereignisse mit Test-Zuschauern ("probe-...") durch.
Kein Chat, keine Änderungen auf Twitch, Overlay ignoriert sie. Am Ende wird alles wieder gelöscht."""
import hashlib, hmac, json, os, sys, time, urllib.request, urllib.error, uuid, datetime

REF = os.environ["PROJECT_REF"]
TOKEN = os.environ["SUPABASE_ACCESS_TOKEN"]
SECRET = hashlib.sha256(("eventsub:" + os.environ["TWITCH_CLIENT_SECRET"]).encode()).hexdigest()[:40]
FN = f"https://{REF}.supabase.co/functions/v1"
P1, P2 = "probe-1", "probe-2"
results = []

def http(url, data=None, headers={}, method=None):
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()

def sql(q):
    st, body = http(f"https://api.supabase.com/v1/projects/{REF}/database/query",
                    json.dumps({"query": q}).encode(),
                    {"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"}, "POST")
    if st >= 300: raise SystemExit(f"SQL-Fehler {st}: {body}\n{q}")
    return json.loads(body)

def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(("OK   " if ok else "FEHL ") + name + (f"  ({detail})" if detail else ""), flush=True)

def send(type_, event, msg_id=None, sig_ok=True):
    msg_id = msg_id or str(uuid.uuid4())
    ts = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    body = json.dumps({"subscription": {"type": type_}, "event": event})
    sig = "sha256=" + hmac.new(SECRET.encode(), (msg_id + ts + body).encode(), hashlib.sha256).hexdigest()
    if not sig_ok: sig = "sha256=" + "0" * 64
    return http(f"{FN}/twitch-eventsub", body.encode(), {
        "Content-Type": "application/json", "Twitch-Eventsub-Message-Id": msg_id,
        "Twitch-Eventsub-Message-Timestamp": ts, "Twitch-Eventsub-Message-Signature": sig,
        "Twitch-Eventsub-Message-Type": "notification"}, "POST")

def user(i): return {"user_id": i, "user_login": i.replace("-", "_"), "user_name": "Probe" + i[-1]}

CLEANUP = f"""
delete from auth.users where raw_user_meta_data->>'provider_id' like 'probe-%';
delete from draws where twitch_id like 'probe-%';
delete from collection where twitch_id like 'probe-%';
delete from stream_limits where twitch_id like 'probe-%';
delete from viewer_stats_year where twitch_id like 'probe-%';
delete from viewer_stats where twitch_id like 'probe-%';
delete from viewers where twitch_id like 'probe-%';
delete from internal where key like 'ny:probe-%';
delete from streams where id = 'probe-stream';
select 1 as ok;"""

def main():
    sql(CLEANUP)
    cfg = {r["key"]: r["value"] for r in sql("select key, value from internal where key in ('reward_common','reward_rare','cron_key')")}
    common, rare, cron = cfg["reward_common"]["id"], cfg["reward_rare"]["id"], cfg["cron_key"]
    if isinstance(cron, str) and cron.startswith('"'): cron = json.loads(cron)

    # 0) Twitch-Verbindung (nur lesen)
    st, body = http(f"{FN}/twitch-tick?mode=check", headers={"x-cron-key": cron})
    check("Twitch-Verbindung (Token, Belohnungen, Ereignisse)", st == 200, body[:600])
    if st == 200:
        j = json.loads(body)
        enabled = [s for s in j["eventsub"] if s.endswith(":enabled")]
        check("Twitch-Ereignisse aktiv", len(enabled) >= 10, f"{len(enabled)} von {len(j['eventsub'])}")
        check("Beide Belohnungen vorhanden", len(j["rewards"]) == 2, json.dumps(j["rewards"], ensure_ascii=False))

    # 1) Sicherheit
    st, _ = send("channel.follow", {**user(P1), "followed_at": "2025-03-01T12:00:00Z"}, sig_ok=False)
    check("Falsche Signatur wird abgelehnt", st == 403, str(st))

    # 2) Statistiken
    send("channel.follow", {**user(P1), "followed_at": "2025-03-01T12:00:00Z"})
    send("channel.subscription.message", {**user(P1), "cumulative_months": 7})
    send("channel.raid", {"from_broadcaster_user_id": P2, "from_broadcaster_user_login": "probe_2", "from_broadcaster_user_name": "Probe2", "viewers": 3})
    mod = [{"set_id": "moderator", "id": "1"}]
    for t in ["hallo", "test", "!cards"]:
        send("channel.chat.message", {"chatter_user_id": P1, "chatter_user_login": "probe_1", "chatter_user_name": "Probe1", "message": {"text": t}, "badges": []})
    send("channel.chat.message", {"chatter_user_id": P1, "chatter_user_login": "probe_1", "chatter_user_name": "Probe1", "message": {"text": "!testkarte epic"}, "badges": mod})
    send("channel.chat.message", {"chatter_user_id": P2, "chatter_user_login": "probe_2", "chatter_user_name": "Probe2", "message": {"text": "!testkarte legendary"}, "badges": []})

    # 3) Karten ziehen
    for _ in range(11):
        send("channel.channel_points_custom_reward_redemption.add", {**user(P1), "id": str(uuid.uuid4()), "reward": {"id": common}})
    for _ in range(6):
        send("channel.channel_points_custom_reward_redemption.add", {**user(P1), "id": str(uuid.uuid4()), "reward": {"id": rare}})
    send("channel.cheer", {**user(P1), "is_anonymous": False, "bits": 300})
    send("channel.cheer", {"is_anonymous": True, "user_id": None, "bits": 500})
    send("channel.subscription.gift", {**user(P1), "is_anonymous": False, "total": 5, "tier": "1000"})
    dup = str(uuid.uuid4())
    send("channel.cheer", {**user(P2), "is_anonymous": False, "bits": 100}, msg_id=dup)
    send("channel.cheer", {**user(P2), "is_anonymous": False, "bits": 100}, msg_id=dup)

    # 4) Zuschauzeit + Silvester-Karte
    sql("""insert into streams (id, started_at) values ('probe-stream', now() - interval '1 hour') on conflict do nothing;
           select add_watchtime('[{"id":"probe-1","login":"probe_1","name":"Probe1"}]'::jsonb, 5, 'probe-stream');
           select add_watchtime('[{"id":"probe-1","login":"probe_1","name":"Probe1"}]'::jsonb, 5, 'probe-stream');
           insert into internal (key, value) values ('ny:probe-1', '{"login":"probe_1","name":"Probe1"}') on conflict do nothing;""")
    st, body = http(f"{FN}/twitch-tick?mode=newyear-probe", headers={"x-cron-key": cron})
    check("Silvester-Karte wird verteilt", st == 200 and body.strip() == "newyear 1", body)
    st, body = http(f"{FN}/twitch-tick?mode=newyear-probe", headers={"x-cron-key": cron})
    check("Silvester-Karte nur einmal pro Person", body.strip() == "newyear 0", body)

    time.sleep(3)
    d = {(r["source"], r["paid_tier"]): r["n"] for r in sql(
        "select source, paid_tier, count(*)::int n from draws where twitch_id='probe-1' group by 1,2")}
    check("Kanalpunkte Common: 10 gezogen, 11. abgelehnt (Limit)", d.get(("channel_points", 1)) == 10, str(d))
    check("Kanalpunkte Rare: 5 gezogen, 6. abgelehnt (Limit)", d.get(("channel_points", 2)) == 5, str(d))
    check("300 Bits = 3 Epic", d.get(("bits", 3)) == 3, str(d))
    check("5 Subs verschenkt = 1 Legendary", d.get(("subs", 4)) == 1, str(d))
    check("!testkarte für Mods", d.get(("test", 3)) == 1, str(d))
    p2 = sql("select source, count(*)::int n from draws where twitch_id='probe-2' group by 1")
    p2d = {r["source"]: r["n"] for r in p2}
    check("!testkarte für normale Zuschauer gesperrt", "test" not in p2d, str(p2d))
    check("Doppelt gesendetes Ereignis zählt nur einmal", p2d.get("bits") == 1, str(p2d))
    tiers = sql("""select d.paid_tier, c.tier, d.bumped from draws d join cards c on c.id=d.card_id where d.twitch_id='probe-1' and d.paid_tier is not null""")
    wrong = [t for t in tiers if t["tier"] != t["paid_tier"] + (1 if t["bumped"] else 0)]
    check("Kartenstufen stimmen (inkl. Glückstreffer)", not wrong, f"{sum(t['bumped'] for t in tiers)} Glückstreffer")
    col = sql("select coalesce(sum(count),0)::int n from collection where twitch_id='probe-1'")[0]["n"]
    check("Sammlung = alle Ziehungen", col == len(tiers) + 1, f"{col} Karten")  # +1 Silvester
    ny = sql("select count(*)::int n from collection where twitch_id='probe-1' and card_id='gemeinsam-ins-jahr'")[0]["n"]
    check("Geheime Karte in der Sammlung", ny == 1)

    s = sql("select * from viewer_stats where twitch_id='probe-1'")[0]
    check("Chat-Nachrichten gezählt, Befehle nicht", s["chat_messages"] == 2, str(s["chat_messages"]))
    check("Sub-Monate", s["sub_months"] == 7, str(s["sub_months"]))
    check("Follower seit", str(s["follower_since"]).startswith("2025-03-01"), str(s["follower_since"]))
    check("Zuschauzeit + Streams", s["watch_minutes"] == 10 and s["streams_watched"] == 1, f"{s['watch_minutes']} Min, {s['streams_watched']} Streams")
    y = sql("select * from viewer_stats_year where twitch_id='probe-1'")
    check("Zuschauzeit pro Jahr", y and y[0]["watch_minutes"] == 10, str(y))
    yy = y[0] if y else {}
    check("Jahreswerte: Chat 2, Bits 300, Geschenk-Subs 5, Subs 1, Streams 1",
          (yy.get("chat_messages"), yy.get("bits"), yy.get("subs_gifted"), yy.get("subs"), yy.get("streams")) == (2, 300, 5, 1, 1), str(yy))
    r2 = sql("select raids_joined from viewer_stats where twitch_id='probe-2'")
    check("Raid gezählt", r2 and r2[0]["raids_joined"] == 1, str(r2))

    # 5) Aufwerten (wie auf der Website eingeloggt)
    uid = str(uuid.uuid4())
    sql(f"""insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
            values ('{uid}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'probe-1@probe.invalid',
                    '{{"provider_id":"probe-1","nickname":"Probe1"}}', now(), now());""")
    linked = sql("select user_id from viewers where twitch_id='probe-1'")[0]["user_id"]
    check("Login wird mit Twitch-Konto verknüpft", linked == uid, str(linked))
    c1 = sql("select id from cards where tier=1 and drawable order by id limit 1")[0]["id"]
    sql(f"insert into collection (twitch_id, card_id, count) values ('probe-1', '{c1}', 6) on conflict (twitch_id, card_id) do update set count = 6")
    before = sql("select coalesce(sum(c.count),0)::int n from collection c join cards k on k.id=c.card_id where twitch_id='probe-1' and k.tier=1")[0]["n"]
    up = sql(f"""begin; set local role authenticated;
                select set_config('request.jwt.claims', '{{"sub":"{uid}","role":"authenticated"}}', true);
                select set_config('request.jwt.claim.sub', '{uid}', true);
                select card_id from upgrade(1::smallint); commit;""")
    after = sql("select coalesce(sum(c.count),0)::int n from collection c join cards k on k.id=c.card_id where twitch_id='probe-1' and k.tier=1")[0]["n"]
    upd = sql("select c.tier from draws d join cards c on c.id=d.card_id where d.twitch_id='probe-1' and d.source='upgrade'")
    check("Aufwerten: 5 Common weg, 1 Rare dazu", before - after == 5 and upd and upd[0]["tier"] == 2, f"{before} -> {after}, {upd}")

    # 6) Öffentliche Sicht (nicht eingeloggt): geheime Karten nicht sichtbar
    st, body = http(f"https://{REF}.supabase.co/rest/v1/cards?select=id&secret=eq.true", headers={"apikey": os.environ["PUBLIC_KEY"]})
    check("Geheime Karten öffentlich unsichtbar", st == 200 and json.loads(body) == [], f"{st} {body[:100]}")

    # 7) Logbuch: vor der Freischaltung zu, Auswertung läuft fehlerfrei (Probelauf wird komplett zurückgerollt)
    H = {"apikey": os.environ["PUBLIC_KEY"], "Content-Type": "application/json"}
    jetzt = datetime.datetime.now(datetime.timezone.utc)
    offen = jetzt >= datetime.datetime(2026, 12, 31, 17, 45, tzinfo=datetime.timezone.utc) or bool(sql("select 1 from internal where key = 'open_at'"))
    ab = sql("select to_char(log_open_at() at time zone 'Europe/Zurich', 'YYYY-MM-DD HH24:MI') t")[0]["t"]
    check("Freischaltung 31.12., 18:45 Zürich", ab == "2026-12-31 18:45" or offen, ab)
    st, body = http(f"https://{REF}.supabase.co/rest/v1/rpc/site_open", b"{}", H, "POST")
    check("Website und Overlay " + ("offen" if offen else "gesperrt"), st == 200 and json.loads(body) == offen, f"{st} {body[:80]}")
    st, body = http(f"https://{REF}.supabase.co/rest/v1/rpc/unlock_all", b'{"p_who":"probe"}', H, "POST")
    check("Freischalten von aussen nicht möglich", st in (401, 403, 404), str(st))
    if jetzt < datetime.datetime(2026, 12, 31, 9, tzinfo=datetime.timezone.utc): # danach würde es wirklich freischalten
        check("Freischalt-Befehl wirkt vor 31.12., 10:05 nicht", sql("select unlock_all('probe') as u")[0]["u"] is False)
    st, body = http(f"https://{REF}.supabase.co/rest/v1/rpc/logbook", b"{}", H, "POST")
    check("Logbuch öffentlich " + ("offen" if offen else "gesperrt"), st == 200 and json.loads(body)["open"] == offen, f"{st} {body[:80]}")
    st, body = http(f"https://{REF}.supabase.co/rest/v1/log_defs?select=n", headers=H)
    check("Logbuch-Tabellen öffentlich nicht lesbar", st in (401, 403, 404), str(st))
    d = sql("select count(*)::int n, count(*) filter (where secret)::int g, (select count(*)::int from log_images) b from log_defs")[0]
    check("Logbuch vollständig: 55 Achievements, 16 geheime mit Bild", (d["n"], d["g"], d["b"]) == (55, 16, 16), str(d))
    st, body = http(f"https://api.supabase.com/v1/projects/{REF}/database/query", json.dumps({"query": """begin;
        insert into streams (id, started_at, ended_at) values ('lb-test', '2027-01-05 18:00+01', '2027-01-06 01:00+01');
        select log_eval('2027-01-06 01:05+01');
        do $$ begin if not exists (select 1 from log_unlocks where n = 5 and k = 1) then raise exception 'Marathon fehlt'; end if; end $$;
        rollback;"""}).encode(), {"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"}, "POST")
    check("Logbuch-Auswertung (Probe-Stream, zurückgerollt)", st < 300, body[:200])
    left = sql("select (select count(*)::int from streams where id='lb-test') s, (select count(*)::int from log_unlocks) u")[0]
    check("Probelauf hat keine Spuren hinterlassen", left["s"] == 0 and (offen or left["u"] == 0), str(left))

if __name__ == "__main__":
    try:
        main()
    finally:
        sql(CLEANUP)
        print("Testdaten gelöscht.")
    bad = [r for r in results if not r[1]]
    print(f"\nErgebnis: {len(results) - len(bad)} von {len(results)} Prüfungen bestanden.")
    sys.exit(1 if bad else 0)
