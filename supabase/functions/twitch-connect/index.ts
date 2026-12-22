// Einmalig vom Kanal-Konto (daedalcraft) aufrufen: verbindet den Kanal,
// legt die Kanalpunkte-Belohnungen und die EventSub-Abos an.
import { appToken, broadcaster, chat, CLIENT_ID, CLIENT_SECRET, currentStreamId, db, EVENTSUB_SECRET, FN_BASE, getInternal, helix, SCOPES, setInternal, SITE, TIER_NAME } from "../_shared/twitch.ts";

const SELF = `${FN_BASE}/twitch-connect`;

// Ergebnis auf der Website anzeigen (Supabase liefert HTML aus Functions nur als Text aus)
const page = (title: string, lines: string[]) => {
  const u = new URL(`${SITE}/verbunden.html`);
  u.searchParams.set("t", title);
  for (const l of lines) u.searchParams.append("l", l);
  return Response.redirect(u.toString(), 302);
};

// zustandsloses "state" (signierter Zeitstempel), damit mehrfaches Laden nicht stört
const enc = new TextEncoder();
async function sign(v: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(EVENTSUB_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode("state:" + v)));
  return [...mac].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}
// mode: "" = Kanal verbinden, "1"/"2" = Test-Ziehung Common/Rare, "undo" = Test-Karten entfernen
async function makeState(mode = "") { const t = String(Date.now()); const v = mode ? `${t}~${mode}` : t; return `${v}.${await sign(v)}`; }
async function checkState(s: string | null): Promise<string | null> {
  if (!s) return null;
  const [v, m] = s.split(".");
  const [t, mode = ""] = v.split("~");
  return m === (await sign(v)) && Date.now() - Number(t) < 15 * 60_000 ? mode : null;
}

// Test-Ziehung ohne Stream: nur diese Konten dürfen sie auslösen
const TESTERS = ["giin_2210", "daedalcraft"];

async function testDraw(u: { id: string; login: string; display_name: string }, mode: string) {
  if (mode === "undo") {
    const { data: rows } = await db.from("draws").select("id, card_id").eq("twitch_id", u.id).eq("source", "test");
    for (const r of rows ?? []) {
      const { data: c } = await db.from("collection").select("count").eq("twitch_id", u.id).eq("card_id", r.card_id).maybeSingle();
      if (c && c.count > 1) await db.from("collection").update({ count: c.count - 1 }).eq("twitch_id", u.id).eq("card_id", r.card_id);
      else await db.from("collection").delete().eq("twitch_id", u.id).eq("card_id", r.card_id);
      await db.from("draws").delete().eq("id", r.id);
    }
    return page("Test-Karten entfernt", [`${rows?.length ?? 0} Test-Karte(n) von ${u.display_name} gelöscht.`]);
  }
  const tier = mode === "2" ? 2 : 1;
  // gleicher Weg wie eine Kanalpunkte-Einlösung, nur als "test" markiert (ohne Stream-Limit)
  const { data, error } = await db.rpc("draw_card", {
    p_twitch_id: u.id, p_login: u.login, p_display: u.display_name, p_paid_tier: tier, p_source: "test", p_stream_id: await currentStreamId(),
  });
  if (error) return page("Fehler", ["Ziehung fehlgeschlagen: " + error.message]);
  const res = data as { card_id: string; bumped: boolean; is_new: boolean };
  const { data: card } = await db.from("cards").select("tier, title, persons(name)").eq("id", res.card_id).single();
  const label = `${(card as any)?.persons?.name ?? card?.title} (${TIER_NAME[card!.tier]})`;
  // unauffällige Zeile statt der echten Ansage (Überraschung bis Silvester)
  await chat("🔧 Technik-Test ok");
  return page("Test-Ziehung ✅", [
    `${u.display_name} hat ${label} gezogen${res.bumped ? " ✨ Glückstreffer, eine Stufe höher!" : ""}${res.is_new ? " NEU!" : ""}`,
    "Jetzt prüfen: OBS-Overlay, Chat-Zeile und deine Sammlung auf der Website.",
  ]);
}

const REWARDS = [
  { key: "reward_common", tier: 1, title: "Card: Common", cost: 100, max: 10, color: "#9AA1AB" },
  { key: "reward_rare", tier: 2, title: "Card: Rare", cost: 250, max: 5, color: "#4A86E0" },
];

async function ensureRewards(b: { id: string; token: string }) {
  const out: string[] = [];
  const mine = await helix(`channel_points/custom_rewards?broadcaster_id=${b.id}&only_manageable_rewards=true`, {}, b.token);
  for (const r of REWARDS) {
    // zuerst über die gespeicherte ID suchen: umbenannte Belohnungen dürfen beim Neu-Verbinden nicht doppelt entstehen
    const saved = await getInternal<{ id: string }>(r.key);
    const existing = mine.data.find((x: any) => x.id === saved?.id) ?? mine.data.find((x: any) => x.title === r.title);
    const body = {
      title: existing?.title ?? r.title, cost: r.cost, background_color: r.color,
      // neu angelegt = pausiert; eingeschaltet wird zum Test bzw. am Silvesterstream
      ...(existing ? {} : { is_enabled: false }),
      prompt: "Zieht eine zufällige Atlantis-Karte (5 % Chance auf die nächste Stufe). Sammlung: cards.daedalcraft.com",
      is_max_per_user_per_stream_enabled: true, max_per_user_per_stream: r.max,
      should_redemptions_skip_request_queue: false,
    };
    const res = existing
      ? await helix(`channel_points/custom_rewards?broadcaster_id=${b.id}&id=${existing.id}`, { method: "PATCH", body: JSON.stringify(body) }, b.token)
      : await helix(`channel_points/custom_rewards?broadcaster_id=${b.id}`, { method: "POST", body: JSON.stringify(body) }, b.token);
    await setInternal(r.key, { id: res.data[0].id, tier: r.tier });
    out.push(`${body.title} (${r.cost} Punkte, max. ${r.max} pro Stream)`);
  }
  return out;
}

async function ensureEventSub(b: { id: string }) {
  const app = await appToken();
  const cb = `${FN_BASE}/twitch-eventsub`;
  const want = [
    ["channel.channel_points_custom_reward_redemption.add", "1", { broadcaster_user_id: b.id }],
    ["channel.cheer", "1", { broadcaster_user_id: b.id }],
    ["channel.subscription.gift", "1", { broadcaster_user_id: b.id }],
    ["channel.subscribe", "1", { broadcaster_user_id: b.id }],
    ["channel.subscription.message", "1", { broadcaster_user_id: b.id }],
    ["channel.follow", "2", { broadcaster_user_id: b.id, moderator_user_id: b.id }],
    ["channel.raid", "1", { to_broadcaster_user_id: b.id }],
    // Logbuch
    ["channel.raid", "1", { from_broadcaster_user_id: b.id }],
    ["channel.hype_train.progress", "2", { broadcaster_user_id: b.id }],
    ["channel.hype_train.end", "2", { broadcaster_user_id: b.id }],
    ["channel.shared_chat.begin", "1", { broadcaster_user_id: b.id }],
    ["stream.online", "1", { broadcaster_user_id: b.id }],
    ["stream.offline", "1", { broadcaster_user_id: b.id }],
    ["channel.chat.message", "1", { broadcaster_user_id: b.id, user_id: b.id }],
  ] as const;
  // alte Abos dieser App entfernen, damit nichts doppelt läuft
  const list = await helix("eventsub/subscriptions", {}, app);
  for (const s of list.data) await helix(`eventsub/subscriptions?id=${s.id}`, { method: "DELETE" }, app);
  const ok: string[] = [], bad: string[] = [];
  for (const [type, version, condition] of want) {
    try {
      await helix("eventsub/subscriptions", {
        method: "POST",
        body: JSON.stringify({ type, version, condition, transport: { method: "webhook", callback: cb, secret: EVENTSUB_SECRET } }),
      }, app);
      ok.push(type);
    } catch (e) {
      bad.push(`${type}: ${(e as Error).message}`);
    }
  }
  return { ok, bad };
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  try {
    if (!code) {
      const t = (url.searchParams.get("test") ?? "").toLowerCase();
      const mode = t === "" ? "" : t === "rare" ? "2" : t === "undo" ? "undo" : "1";
      const state = await makeState(mode);
      const auth = new URL("https://id.twitch.tv/oauth2/authorize");
      // Test braucht keine Rechte, nur den Namen des Kontos
      auth.search = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: SELF, response_type: "code", scope: mode ? "" : SCOPES.join(" "), state, force_verify: "true" }).toString();
      return Response.redirect(auth.toString(), 302);
    }
    const mode = await checkState(url.searchParams.get("state"));
    if (mode === null) return page("Fehler", ["Der Link ist abgelaufen, bitte den Verbindungs-Link nochmal öffnen."]);
    const r = await fetch("https://id.twitch.tv/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, code, grant_type: "authorization_code", redirect_uri: SELF }),
    });
    const tok = await r.json();
    if (!tok.access_token) return page("Fehler", ["Twitch-Anmeldung fehlgeschlagen: " + (tok.message ?? JSON.stringify(tok))]);
    const me = await helix("users", {}, tok.access_token);
    const u = me.data[0];
    if (mode) {
      if (!TESTERS.includes(u.login.toLowerCase())) return page("Kein Zugriff", [`Das Konto ${u.login} darf keine Test-Ziehung auslösen.`]);
      return await testDraw(u, mode);
    }
    const expected = (Deno.env.get("TWITCH_CHANNEL") || "daedalcraft").toLowerCase();
    if (u.login.toLowerCase() !== expected) {
      return page("Falsches Konto", [`Angemeldet als ${u.login}. Bitte bei Twitch mit dem Kanal-Konto ${expected} einloggen und den Link nochmal öffnen.`]);
    }
    await setInternal("broadcaster", { id: u.id, login: u.login, token: tok.access_token, refresh: tok.refresh_token, exp: Date.now() + tok.expires_in * 1000 });
    const b = await broadcaster();
    let rewards: string[] = [], rewardErr = "";
    try { rewards = await ensureRewards(b); } catch (e) { rewardErr = (e as Error).message; }
    const es = await ensureEventSub(b);
    return page("Kanal verbunden ✅", [
      `Kanal ${u.display_name} ist mit Daedal Cards verbunden.`,
      ...(rewards.length ? rewards.map((x) => "Belohnung: " + x + " (ausgeschaltet)") : ["⚠️ Belohnungen: " + rewardErr]),
      `Twitch-Ereignisse: ${es.ok.length} von ${es.ok.length + es.bad.length} aktiv.`,
      ...es.bad.map((x) => "⚠️ " + x),
    ]);
  } catch (e) {
    return page("Fehler", [(e as Error).message]);
  }
});
