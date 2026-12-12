// Einmalig vom Kanal-Konto (daedalcraft) aufrufen: verbindet den Kanal,
// legt die Kanalpunkte-Belohnungen und die EventSub-Abos an.
import { appToken, broadcaster, CLIENT_ID, CLIENT_SECRET, EVENTSUB_SECRET, FN_BASE, getInternal, helix, SCOPES, setInternal } from "../_shared/twitch.ts";

const SELF = `${FN_BASE}/twitch-connect`;

const page = (title: string, body: string) =>
  new Response(`<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
  <body style="background:#121218;color:#eee;font-family:system-ui;max-width:640px;margin:40px auto;padding:0 16px;line-height:1.5"><h1>${title}</h1>${body}</body>`,
    { headers: { "Content-Type": "text/html; charset=utf-8" } });

const REWARDS = [
  { key: "reward_common", tier: 1, title: "Atlantis-Karte: Common", cost: 100, max: 10, color: "#9AA1AB" },
  { key: "reward_rare", tier: 2, title: "Atlantis-Karte: Rare", cost: 250, max: 5, color: "#4A86E0" },
];

async function ensureRewards(b: { id: string; token: string }) {
  const out: string[] = [];
  const mine = await helix(`channel_points/custom_rewards?broadcaster_id=${b.id}&only_manageable_rewards=true`, {}, b.token);
  for (const r of REWARDS) {
    const existing = mine.data.find((x: any) => x.title === r.title);
    const body = {
      title: r.title, cost: r.cost, background_color: r.color,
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
    out.push(`${r.title} (${r.cost} Punkte, max. ${r.max} pro Stream)`);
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
      const state = crypto.randomUUID();
      await setInternal("oauth_state", state);
      const auth = new URL("https://id.twitch.tv/oauth2/authorize");
      auth.search = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: SELF, response_type: "code", scope: SCOPES.join(" "), state, force_verify: "true" }).toString();
      return Response.redirect(auth.toString(), 302);
    }
    if (url.searchParams.get("state") !== (await getInternal("oauth_state"))) return page("Fehler", "<p>Ungültiger Ablauf, bitte nochmal starten.</p>");
    const r = await fetch("https://id.twitch.tv/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, code, grant_type: "authorization_code", redirect_uri: SELF }),
    });
    const tok = await r.json();
    if (!tok.access_token) return page("Fehler", `<pre>${JSON.stringify(tok)}</pre>`);
    const me = await helix("users", {}, tok.access_token);
    const u = me.data[0];
    const expected = (Deno.env.get("TWITCH_CHANNEL") || "daedalcraft").toLowerCase();
    if (u.login.toLowerCase() !== expected) {
      return page("Falsches Konto", `<p>Angemeldet als <b>${u.login}</b>. Bitte mit dem Kanal-Konto <b>${expected}</b> verbinden.</p>`);
    }
    await setInternal("broadcaster", { id: u.id, login: u.login, token: tok.access_token, refresh: tok.refresh_token, exp: Date.now() + tok.expires_in * 1000 });
    const b = await broadcaster();
    let rewards: string[] = [], rewardErr = "";
    try { rewards = await ensureRewards(b); } catch (e) { rewardErr = (e as Error).message; }
    const es = await ensureEventSub(b);
    return page("Kanal verbunden ✅", `<p>Kanal <b>${u.display_name}</b> ist mit Daedal Cards verbunden.</p>
      <h3>Kanalpunkte-Belohnungen</h3>${rewards.length ? `<ul>${rewards.map((x) => `<li>${x}</li>`).join("")}</ul>` : `<p>⚠️ ${rewardErr}</p>`}
      <h3>Twitch-Ereignisse</h3><p>${es.ok.length} von ${es.ok.length + es.bad.length} aktiv.</p>${es.bad.length ? `<pre>${es.bad.join("\n")}</pre>` : ""}
      <p>Du kannst dieses Fenster schliessen.</p>`);
  } catch (e) {
    return page("Fehler", `<pre>${(e as Error).message}</pre>`);
  }
});
