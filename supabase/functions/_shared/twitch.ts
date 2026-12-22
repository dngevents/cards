// Gemeinsame Helfer für die Twitch-Anbindung
import { createClient } from "npm:@supabase/supabase-js@2";

export const CLIENT_ID = Deno.env.get("TWITCH_CLIENT_ID")!;
export const CLIENT_SECRET = Deno.env.get("TWITCH_CLIENT_SECRET")!;
export const EVENTSUB_SECRET = Deno.env.get("EVENTSUB_SECRET")!;
export const FN_BASE = `${Deno.env.get("SUPABASE_URL")}/functions/v1`;
export const SITE = "https://cards.daedalcraft.com";

function serviceKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    return keys.default ?? Object.values(keys)[0];
  } catch { return ""; }
}
export const db = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), {
  auth: { persistSession: false },
});

export const SCOPES = [
  "channel:read:redemptions", "channel:manage:redemptions", "bits:read",
  "channel:read:subscriptions", "moderator:read:chatters", "moderator:read:followers",
  "user:read:chat", "user:write:chat", "user:bot", "channel:bot",
  // Logbuch: Hype Train, VIPs und Mods im Chat
  "channel:read:hype_train", "channel:read:vips", "moderation:read",
];

export async function getInternal<T = any>(key: string): Promise<T | null> {
  const { data, error } = await db.from("internal").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error("Lesen fehlgeschlagen: " + error.message);
  return (data?.value as T) ?? null;
}
export async function setInternal(key: string, value: unknown) {
  const { error } = await db.from("internal").upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) throw new Error("Speichern fehlgeschlagen: " + error.message);
}

// App-Token (für EventSub-Webhooks)
export async function appToken(): Promise<string> {
  const c = await getInternal<{ token: string; exp: number }>("app_token");
  if (c && c.exp > Date.now() + 60_000) return c.token;
  const r = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: "client_credentials" }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error("App-Token fehlgeschlagen: " + JSON.stringify(j));
  await setInternal("app_token", { token: j.access_token, exp: Date.now() + j.expires_in * 1000 });
  return j.access_token;
}

// Token des Kanals (daedalcraft), wird automatisch erneuert
export async function broadcaster(): Promise<{ id: string; login: string; token: string }> {
  const b = await getInternal<any>("broadcaster");
  if (!b) throw new Error("Kanal noch nicht verbunden (twitch-connect aufrufen)");
  if (b.exp > Date.now() + 120_000) return b;
  const r = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: "refresh_token", refresh_token: b.refresh }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error("Token-Erneuerung fehlgeschlagen: " + JSON.stringify(j));
  const nb = { ...b, token: j.access_token, refresh: j.refresh_token ?? b.refresh, exp: Date.now() + j.expires_in * 1000 };
  await setInternal("broadcaster", nb);
  return nb;
}

export async function helix(path: string, init: RequestInit = {}, token?: string) {
  const t = token ?? (await broadcaster()).token;
  const r = await fetch("https://api.twitch.tv/helix/" + path, {
    ...init,
    headers: { "Client-Id": CLIENT_ID, Authorization: `Bearer ${t}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const text = await r.text();
  const body = text ? JSON.parse(text) : {};
  if (!r.ok) throw new Error(`Helix ${path}: ${r.status} ${text}`);
  return body;
}

export async function chat(message: string) {
  try {
    const b = await broadcaster();
    await helix("chat/messages", { method: "POST", body: JSON.stringify({ broadcaster_id: b.id, sender_id: b.id, message: message.slice(0, 480) }) }, b.token);
  } catch (e) {
    console.error("chat", e);
  }
}

export async function currentStreamId(): Promise<string | null> {
  const { data } = await db.from("streams").select("id").is("ended_at", null).order("started_at", { ascending: false }).limit(1).maybeSingle();
  return data?.id ?? null;
}

// ---------- Daedal's Logbook ----------
// Das Logbuch darf nie eine Ziehung oder Statistik stören: Fehler nur protokollieren
async function quietRpc(fn: string, args: Record<string, unknown> = {}) {
  try {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  } catch (e) {
    console.error("logbuch", fn, e);
    return null;
  }
}
export const logEvent = (kind: string, amount = 1, whoId: string | null = null, who: string | null = null) =>
  quietRpc("log_event", { p_kind: kind, p_amount: amount, p_who_id: whoId, p_who: who });
export const logShared = () => quietRpc("log_shared");
export const logCommand = (text: string, who: string) => quietRpc("log_command", { p_text: text, p_who: who });
export const logTick = (stream: string, viewers: number, people: unknown[], modsKnown: boolean) =>
  quietRpc("log_tick", { p_stream_id: stream, p_viewers: viewers, p_people: people, p_mods_known: modsKnown });
export const logEval = () => quietRpc("log_eval");

export const TIER_NAME: Record<number, string> = { 1: "Common", 2: "Rare", 3: "Epic", 4: "Legendary", 5: "Unique" };
