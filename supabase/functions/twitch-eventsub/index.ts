// Empfängt Twitch-EventSub-Ereignisse (Kanalpunkte, Bits, Subs, Chat, Follows, Raids, Stream an/aus)
import { broadcaster, chat, currentStreamId, db, EVENTSUB_SECRET, getInternal, helix, logCommand, logEval, logEvent, logShared, SITE, TIER_NAME } from "../_shared/twitch.ts";

const enc = new TextEncoder();
async function verify(req: Request, body: string) {
  const id = req.headers.get("Twitch-Eventsub-Message-Id") ?? "";
  const ts = req.headers.get("Twitch-Eventsub-Message-Timestamp") ?? "";
  const sig = req.headers.get("Twitch-Eventsub-Message-Signature") ?? "";
  const key = await crypto.subtle.importKey("raw", enc.encode(EVENTSUB_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(id + ts + body)));
  const hex = "sha256=" + [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ sig.charCodeAt(i);
  // Wiederholungen und zu alte Nachrichten ignorieren
  return diff === 0 && Math.abs(Date.now() - Date.parse(ts)) < 10 * 60_000;
}

async function seen(id: string) {
  const { error } = await db.from("internal").insert({ key: "msg:" + id, value: true });
  return !!error; // Primärschlüssel-Konflikt = schon verarbeitet
}

async function draw(userId: string, login: string, name: string, tier: number, source: string) {
  const stream = await currentStreamId();
  const { data, error } = await db.rpc("draw_card", {
    p_twitch_id: userId, p_login: login, p_display: name, p_paid_tier: tier, p_source: source, p_stream_id: stream,
  });
  if (error) throw error;
  // Limit erreicht: Postgres liefert eine leere Zeile (alle Felder null) statt null
  return (data?.card_id ? data : null) as null | { card_id: string; bumped: boolean; is_new: boolean };
}

async function cardLabel(cardId: string) {
  const { data } = await db.from("cards").select("tier, title, persons(name)").eq("id", cardId).single();
  return `${(data as any)?.persons?.name ?? data?.title} (${TIER_NAME[data!.tier]})`;
}

// Generalprobe: Test-Zuschauer "probe-..." laufen komplett still (kein Chat, keine Twitch-Änderungen)
let quiet = false;
async function say(message: string) {
  if (quiet) { console.log("[still]", message); return; }
  await chat(message);
}

async function announce(name: string, res: { card_id: string; bumped: boolean; is_new: boolean }) {
  // Giin 16.12./21.12.: beim Kartenziehen KEINE Chat-Meldung mehr, nur das Overlay zeigt die Karte (ansehen auf der Homepage)
  console.log("[gezogen]", name, res.card_id, res.bumped ? "bumped" : "", res.is_new ? "neu" : "");
}

// Bis 31.12.2026, 18:45 Schweizer Zeit wird NICHTS gezogen (Giin 13.12., vorgezogen 21.12. und 31.12.),
// ausser ein Mod schaltet am 31.12. ab 10:05 mit "!freischalten atlantis" früher frei (Giin 22.12.)
const OPEN = Date.UTC(2026, 11, 31, 17, 45), EARLY = Date.UTC(2026, 11, 31, 9, 5);
let opened = false;
async function isOpen() {
  if (opened || Date.now() >= OPEN) return true;
  if (Date.now() < EARLY) return false;
  const { data, error } = await db.rpc("site_open");
  if (error) console.error("site_open", error.message); // im Zweifel zu
  return (opened = data === true);
}

async function handle(type: string, e: any) {
  quiet = [e.user_id, e.chatter_user_id, e.from_broadcaster_user_id].some((x) => String(x ?? "").startsWith("probe-"));
  const locked = !quiet && !(await isOpen()); // Generalprobe darf testen
  // Logbuch: zählt auch anonyme Bits und Sub-Geschenke
  if (type === "channel.cheer") await logEvent("bits", e.bits, e.is_anonymous ? null : e.user_id, e.is_anonymous ? null : e.user_name);
  if (type === "channel.subscription.gift") await logEvent("gift", e.total, e.is_anonymous ? null : e.user_id, e.is_anonymous ? null : e.user_name);
  if (locked && ["channel.cheer", "channel.subscription.gift"].includes(type)) {
    // Statistik ja, Karten nein
    if (type === "channel.cheer" && !e.is_anonymous && e.user_id) await db.rpc("add_year", { p_twitch_id: e.user_id, p_login: e.user_login, p_display: e.user_name, p_field: "bits", p_n: e.bits });
    if (type === "channel.subscription.gift" && !e.is_anonymous && e.user_id) await db.rpc("add_year", { p_twitch_id: e.user_id, p_login: e.user_login, p_display: e.user_name, p_field: "subs_gifted", p_n: e.total });
    return;
  }
  switch (type) {
    case "channel.channel_points_custom_reward_redemption.add": {
      const common = await getInternal<any>("reward_common");
      const rare = await getInternal<any>("reward_rare");
      const tier = e.reward.id === common?.id ? 1 : e.reward.id === rare?.id ? 2 : 0;
      if (!tier) { // andere Belohnungen: nur fürs Logbuch
        await logEvent("points", e.reward.cost ?? 0, quiet ? e.user_id : e.reward.id, e.reward.title ?? null);
        return;
      }
      if (locked) { // vor Silvester: still zurückerstatten
        const b = await broadcaster();
        await helix(`channel_points/custom_rewards/redemptions?broadcaster_id=${b.id}&reward_id=${e.reward.id}&id=${e.id}`, { method: "PATCH", body: JSON.stringify({ status: "CANCELED" }) }, b.token).catch((x) => console.error(x));
        return;
      }
      const res = await draw(e.user_id, e.user_login, e.user_name, tier, "channel_points");
      const b = await broadcaster();
      if (!quiet) await helix(`channel_points/custom_rewards/redemptions?broadcaster_id=${b.id}&reward_id=${e.reward.id}&id=${e.id}`, {
        method: "PATCH", body: JSON.stringify({ status: res ? "FULFILLED" : "CANCELED" }),
      }, b.token).catch((x) => console.error(x));
      if (res) await logEvent("points", e.reward.cost ?? 0, quiet ? e.user_id : e.reward.id, e.reward.title ?? null);
      if (res) await announce(e.user_name, res); // Limit erreicht: Punkte gehen still zurück (CANCELED), keine Chat-Meldung
      return;
    }
    case "channel.cheer": {
      if (e.is_anonymous || !e.user_id) return;
      await db.rpc("add_year", { p_twitch_id: e.user_id, p_login: e.user_login, p_display: e.user_name, p_field: "bits", p_n: e.bits });
      const n = Math.floor(e.bits / 100);
      for (let i = 0; i < n; i++) {
        const res = await draw(e.user_id, e.user_login, e.user_name, 3, "bits");
        if (res) await announce(e.user_name, res);
      }
      return;
    }
    case "channel.subscription.gift": {
      if (e.is_anonymous || !e.user_id) return;
      await db.rpc("add_year", { p_twitch_id: e.user_id, p_login: e.user_login, p_display: e.user_name, p_field: "subs_gifted", p_n: e.total });
      const n = Math.floor(e.total / 5);
      for (let i = 0; i < n; i++) {
        const res = await draw(e.user_id, e.user_login, e.user_name, 4, "subs");
        if (res) await announce(e.user_name, res);
      }
      return;
    }
    case "channel.subscribe":
      await logEvent("sub", 1, e.user_id, e.user_name);
      if (!e.is_gift) await db.rpc("add_year", { p_twitch_id: e.user_id, p_login: e.user_login, p_display: e.user_name, p_field: "subs", p_n: 1 });
      await db.rpc("set_stat", { p_twitch_id: e.user_id, p_login: e.user_login, p_display: e.user_name, p_sub_months: 1 });
      return;
    case "channel.subscription.message":
      await logEvent("sub", 1, e.user_id, e.user_name);
      await db.rpc("add_year", { p_twitch_id: e.user_id, p_login: e.user_login, p_display: e.user_name, p_field: "subs", p_n: 1 });
      await db.rpc("set_stat", { p_twitch_id: e.user_id, p_login: e.user_login, p_display: e.user_name, p_sub_months: e.cumulative_months ?? 1 });
      return;
    case "channel.follow":
      await logEvent("follow", 1, e.user_id, e.user_name);
      await db.rpc("set_stat", { p_twitch_id: e.user_id, p_login: e.user_login, p_display: e.user_name, p_follower_since: e.followed_at });
      return;
    case "channel.raid":
      if (e.from_broadcaster_user_id === (await broadcaster()).id) { // Daedal raidet jemanden
        await logEvent("raid_out", e.viewers ?? 0, e.to_broadcaster_user_id, e.to_broadcaster_user_name);
        return;
      }
      await logEvent("raid_in", e.viewers ?? 0, e.from_broadcaster_user_id, e.from_broadcaster_user_name);
      // Twitch meldet nur, wer den Raid anführt (nicht, wer mitkommt)
      await db.rpc("set_stat", { p_twitch_id: e.from_broadcaster_user_id, p_login: e.from_broadcaster_user_login, p_display: e.from_broadcaster_user_name, p_raid_inc: 1 });
      await db.rpc("add_year", { p_twitch_id: e.from_broadcaster_user_id, p_login: e.from_broadcaster_user_login, p_display: e.from_broadcaster_user_name, p_field: "raids", p_n: 1 });
      return;
    case "channel.hype_train.progress":
    case "channel.hype_train.end":
      await logEvent("hype", e.level ?? 1, e.id, e.type ?? null); // who_id = Hype Train, damit jeder nur einmal zählt
      return;
    case "channel.shared_chat.begin":
      await logShared();
      return;
    case "stream.online": {
      const { data: old } = await db.from("streams").select("ended_at").eq("id", e.id).maybeSingle();
      if (old?.ended_at) await logEvent("resume"); // derselbe Stream ist nach einem Abbruch wieder da
      await db.from("streams").upsert({ id: e.id, started_at: e.started_at, ended_at: null });
      return;
    }
    case "stream.offline":
      await db.from("streams").update({ ended_at: new Date().toISOString() }).is("ended_at", null);
      return;
    case "channel.chat.message": {
      const b = await broadcaster();
      // gemeinsamer Chat (Stream Together): Nachrichten aus fremden Kanälen zählen nicht
      if (e.source_broadcaster_user_id && e.source_broadcaster_user_id !== b.id) { await logShared(); return; }
      if (e.chatter_user_id === b.id && (e.message?.text?.startsWith("🔱") || e.message?.text?.startsWith("🔧"))) return; // eigene Ansagen nicht zählen
      const text = (e.message?.text ?? "").trim().toLowerCase();
      // Befehle (!...) sind keine Chatnachrichten und zählen nicht
      if (!text.startsWith("!")) await db.rpc("count_chat", { p_twitch_id: e.chatter_user_id, p_login: e.chatter_user_login, p_display: e.chatter_user_name });
      // Testbefehl nur für Streamer/Mods: !testkarte common|rare|epic|legendary
      const isMod = (e.badges ?? []).some((x: any) => ["broadcaster", "moderator", "lead_moderator"].includes(x.set_id));
      // Notfall: alles sofort freischalten (Website, Overlay, Ziehen, Logbuch)
      if (isMod && !quiet && /^!freischalten\s+atlantis$/.test(text)) {
        const { data, error } = await db.rpc("unlock_all", { p_who: e.chatter_user_name });
        console.log("[freischalten]", e.chatter_user_name, data, error?.message ?? "");
        return;
      }
      if (isMod && text.startsWith("!testkarte") && !locked) {
        const word = text.split(/\s+/)[1] ?? "common";
        const tier = ({ common: 1, rare: 2, epic: 3, legendary: 4 } as Record<string, number>)[word] ?? 1;
        const res = await draw(e.chatter_user_id, e.chatter_user_login, e.chatter_user_name, tier, "test");
        if (res) await announce(e.chatter_user_name + " (Test)", res);
        return;
      }
      if (isMod && text.startsWith("!") && !quiet && await logCommand(text, e.chatter_user_name)) return;
      if ((text === "!cards" || text === "!karten") && !locked) {
        await say(`@${e.chatter_user_name} Deine Sammlung: ${SITE}/#/u/${e.chatter_user_login}`);
      }
      // Silvester: wer zwischen 23:55 und 00:05 (Schweizer Zeit) schreibt, ist "dabei"
      const now = new Date();
      const nyStart = Date.UTC(2026, 11, 31, 22, 55), nyEnd = Date.UTC(2026, 11, 31, 23, 5);
      if (now.getTime() >= nyStart && now.getTime() <= nyEnd) {
        await db.from("internal").upsert({ key: "ny:" + e.chatter_user_id, value: { login: e.chatter_user_login, name: e.chatter_user_name } });
      }
      return;
    }
  }
}

Deno.serve(async (req) => {
  const body = await req.text();
  if (!(await verify(req, body))) return new Response("bad signature", { status: 403 });
  const msg = JSON.parse(body);
  const kind = req.headers.get("Twitch-Eventsub-Message-Type");
  if (kind === "webhook_callback_verification") return new Response(msg.challenge, { headers: { "Content-Type": "text/plain" } });
  if (kind === "revocation") {
    console.error("EventSub widerrufen", msg.subscription);
    return new Response("ok");
  }
  const id = req.headers.get("Twitch-Eventsub-Message-Id")!;
  if (await seen(id)) return new Response("dup");
  try {
    await handle(msg.subscription.type, msg.event);
    if (msg.subscription.type !== "channel.chat.message" && !quiet) await logEval();
  } catch (e) {
    console.error(msg.subscription.type, e);
  }
  return new Response("ok");
});
