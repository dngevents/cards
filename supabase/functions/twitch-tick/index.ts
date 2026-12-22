// Vom Zeitplan (pg_cron) aufgerufen:
//  tick      alle 5 Min: Zuschauzeit + Streams für alle im Chat, Raid-Mitglieder
//  followers täglich: "Follower since" für alle Follower nachziehen
//  newyear   31.12. 24:00: geheime Karte "Gemeinsam ins Jahr"
import { appToken, broadcaster, chat, db, getInternal, helix, logEval, logTick } from "../_shared/twitch.ts";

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

// Alle IDs einer Liste (Mods, VIPs). null = Recht fehlt noch (Kanal neu verbinden)
async function idSet(path: string, token: string): Promise<Set<string> | null> {
  try {
    const ids = new Set<string>();
    let cursor = "";
    do {
      const r = await helix(`${path}&first=100${cursor ? "&after=" + cursor : ""}`, {}, token);
      for (const x of r.data) ids.add(x.user_id);
      cursor = r.pagination?.cursor ?? "";
    } while (cursor);
    return ids;
  } catch (e) {
    console.error("logbuch", path.split("?")[0], (e as Error).message);
    return null;
  }
}

async function liveStream(b: { id: string; token: string }) {
  const r = await helix(`streams?user_id=${b.id}`, {}, b.token);
  const s = r.data[0];
  if (!s) {
    // Twitch zeigt einen frisch gestarteten Stream erst nach ein paar Minuten an: nicht vorschnell beenden
    await db.from("streams").update({ ended_at: new Date().toISOString() }).is("ended_at", null)
      .lt("started_at", new Date(Date.now() - 10 * 60_000).toISOString());
    return null;
  }
  // Umgekehrt bleibt ein gerade beendeter Stream kurz sichtbar: dann nicht wieder öffnen
  const { data: old } = await db.from("streams").select("ended_at").eq("id", s.id).maybeSingle();
  if (old?.ended_at && Date.now() - Date.parse(old.ended_at) < 6 * 60_000) return null;
  await db.from("streams").upsert({ id: s.id, started_at: s.started_at, ended_at: null });
  return { id: s.id as string, viewers: (s.viewer_count ?? 0) as number };
}

Deno.serve(async (req) => {
  const key = req.headers.get("x-cron-key");
  if (!key || key !== (await getInternal<string>("cron_key"))) return new Response("forbidden", { status: 403 });
  const mode = new URL(req.url).searchParams.get("mode") ?? "tick";
  let b;
  try { b = await broadcaster(); } catch { return new Response("not connected"); }

  if (mode === "tick") {
    const stream = await liveStream(b);
    if (!stream) { await logEval(); return new Response("offline"); }
    const list = await chatters(b);
    const { data } = await db.rpc("add_watchtime", { p_chatters: list, p_minutes: 5, p_stream_id: stream.id });
    const mods = await idSet(`moderation/moderators?broadcaster_id=${b.id}`, b.token);
    const vips = await idSet(`channels/vips?broadcaster_id=${b.id}`, b.token);
    await logTick(stream.id, stream.viewers, list.filter((c) => c.id !== b.id).map((c) => ({ ...c, mod: !!mods?.has(c.id), vip: !!vips?.has(c.id) })), !!mods);
    await logEval();
    return new Response(`ok ${data}`);
  }

  if (mode === "check") {
    // Generalprobe: Twitch-Verbindung prüfen, ohne etwas zu verändern
    const live = (await helix(`streams?user_id=${b.id}`, {}, b.token)).data.length > 0;
    const n = (await chatters(b)).length;
    const rw = await helix(`channel_points/custom_rewards?broadcaster_id=${b.id}&only_manageable_rewards=true`, {}, b.token);
    const subs = await helix("eventsub/subscriptions", {}, await appToken());
    return Response.json({
      login: b.login, live, chatters: n,
      rewards: rw.data.map((r: any) => ({ title: r.title, enabled: r.is_enabled, cost: r.cost })),
      eventsub: subs.data.map((s: any) => `${s.type}:${s.status}`),
    });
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

  if (mode === "newyear" || mode === "newyear-probe") {
    const probe = mode === "newyear-probe"; // Generalprobe: nur Test-Zuschauer, kein Chat
    const people = new Map<string, { login: string; name: string }>();
    if (!probe) for (const c of await chatters(b)) people.set(c.id, { login: c.login, name: c.name });
    const { data: wrote } = await db.from("internal").select("key, value").like("key", probe ? "ny:probe-%" : "ny:%");
    for (const w of wrote ?? []) people.set(w.key.slice(3), w.value as any);
    let n = 0;
    for (const [id, p] of people) {
      const { data } = await db.rpc("give_card", { p_twitch_id: id, p_login: p.login, p_display: p.name, p_card_id: "gemeinsam-ins-jahr", p_source: "event" });
      if (data?.id) n++; // leere Zeile = hatte die Karte schon
    }
    if (probe) return new Response(`newyear ${n}`);
    await chat(`🎆 Frohes neues Jahr! ${n} von euch haben die geheime Karte „Gemeinsam ins Jahr“ bekommen. Schaut nach: cards.daedalcraft.com`);
    return new Response(`newyear ${n}`);
  }
  return new Response("unknown mode", { status: 400 });
});
