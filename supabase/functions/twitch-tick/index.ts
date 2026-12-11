// Vom Zeitplan (pg_cron) aufgerufen:
//  tick      alle 5 Min: Zuschauzeit + Streams für alle im Chat, Raid-Mitglieder
//  followers täglich: "Follower since" für alle Follower nachziehen
//  newyear   31.12. 24:00: geheime Karte "Gemeinsam ins Jahr"
import { broadcaster, chat, db, getInternal, helix } from "../_shared/twitch.ts";

async function chatters(b: { id: string; token: string }) {
  const all: { id: string; login: string; name: string }[] = [];
  let cursor = "";
  do {
    const r = await helix(`chat/chatters?broadcaster_id=${b.id}&moderator_id=${b.id}&first=1000${cursor ? "&after=" + cursor : ""}`, {}, b.token);
    for (const c of r.data) all.push({ id: c.user_id, login: c.user_login, name: c.user_name });
    cursor = r.pagination?.cursor ?? "";
  } while (cursor);
  return all;
}

async function liveStream(b: { id: string; token: string }) {
  const r = await helix(`streams?user_id=${b.id}`, {}, b.token);
  const s = r.data[0];
  if (!s) {
    await db.from("streams").update({ ended_at: new Date().toISOString() }).is("ended_at", null);
    return null;
  }
  await db.from("streams").upsert({ id: s.id, started_at: s.started_at });
  return s.id as string;
}

Deno.serve(async (req) => {
  const key = req.headers.get("x-cron-key");
  if (!key || key !== (await getInternal<string>("cron_key"))) return new Response("forbidden", { status: 403 });
  const mode = new URL(req.url).searchParams.get("mode") ?? "tick";
  let b;
  try { b = await broadcaster(); } catch { return new Response("not connected"); }

  if (mode === "tick") {
    const stream = await liveStream(b);
    if (!stream) return new Response("offline");
    const list = await chatters(b);
    const { data } = await db.rpc("add_watchtime", { p_chatters: list, p_minutes: 5, p_stream_id: stream });
    return new Response(`ok ${data}`);
  }

  if (mode === "followers") {
    let cursor = "", n = 0;
    do {
      const r = await helix(`channels/followers?broadcaster_id=${b.id}&first=100${cursor ? "&after=" + cursor : ""}`, {}, b.token);
      for (const f of r.data) {
        await db.rpc("set_stat", { p_twitch_id: f.user_id, p_login: f.user_login, p_display: f.user_name, p_follower_since: f.followed_at });
        n++;
      }
      cursor = r.pagination?.cursor ?? "";
    } while (cursor);
    return new Response(`followers ${n}`);
  }

  if (mode === "newyear") {
    const people = new Map<string, { login: string; name: string }>();
    for (const c of await chatters(b)) people.set(c.id, { login: c.login, name: c.name });
    const { data: wrote } = await db.from("internal").select("key, value").like("key", "ny:%");
    for (const w of wrote ?? []) people.set(w.key.slice(3), w.value as any);
    let n = 0;
    for (const [id, p] of people) {
      const { data } = await db.rpc("give_card", { p_twitch_id: id, p_login: p.login, p_display: p.name, p_card_id: "gemeinsam-ins-jahr", p_source: "event" });
      if (data) n++;
    }
    await chat(`🎆 Frohes neues Jahr! ${n} von euch haben die geheime Karte „Gemeinsam ins Jahr“ bekommen. Schaut nach: cards.daedalcraft.com`);
    return new Response(`newyear ${n}`);
  }
  return new Response("unknown mode", { status: 400 });
});
