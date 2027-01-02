// Gemeinsame Darstellung der Karten (Website + OBS-Overlay)
export const TIERS = { 1: "Common", 2: "Rare", 3: "Epic", 4: "Legendary", 5: "Unique" };
export const STAR = { 1: "sf_normal", 2: "sf_rare", 3: "sf_epic", 4: "sf_legend", 5: "sf_legend" };
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => (n == null ? "–" : Number(n).toLocaleString("de-CH"));

// Werte auf den Karten: Jahr 2027 (die Gesamtzahlen in viewer_stats laufen im Hintergrund weiter)
export const STATS_SELECT = "login, viewer_stats(follower_since, sub_months), viewer_stats_year(year, watch_minutes, chat_messages, streams, raids)";
export const cardStats = (r) => ({ ...(r.viewer_stats || {}), year: (r.viewer_stats_year || []).find((y) => y.year === 2027) || {} });

// Werte auf Spezialkarten ohne Person (Karten-ID -> Zeilen)
const SPECIAL_ROWS = {
  "gemeinsam-ins-jahr": [["Event", "New Year's Eve 2026"], ["Place", "Daedal's Twitch stream"], ["At midnight", "I was there!"]],
  "jahreswechsel-riff": [["Server", "Daedals Riff"], ["Midnight", "00:00"], ["Players at the reef", "7"]],
};

// Daedal ist der Streamer: eigene Zeilen und Streamzeit statt Zuschauerwerten
const STREAMER = "daedal";
const streamerRows = (min) => [
  ["Role", "Streamer"], ["Twitch", "daedalcraft"],
  ["Stream time 2027", min == null ? "–" : fmt(Math.round(min / 60)) + " h"],
  ["Set", "Year of Atlantis"],
];
export const loadStreamMinutes = async (sb) => (await sb.rpc("stream_minutes", { p_year: 2027 })).data ?? null;

// data = { persons: {id: person}, stats: {login: cardStats}, streamMinutes }
export function cardHTML(card, data) {

  const p = card.person_id ? data.persons[card.person_id] : null;
  const name = p ? p.name : card.title;
  const sub = p ? p.subtitle : card.subtitle;
  const nr = p ? "V/" + String(p.nr).padStart(2, "0") : "★";
  const st = p && p.twitch_login ? data.stats[p.twitch_login] : null;
  const rows = p?.id === STREAMER ? streamerRows(data.streamMinutes) : p ? [
    ["Watchtime 2027", st ? Math.round((st.year.watch_minutes || 0) / 60) + " h" : "–"],
    ["Chat messages 2027", st ? fmt(st.year.chat_messages || 0) : "–"],
    ["Streams 2027", st ? fmt(st.year.streams || 0) : "–"],
    ["Raids 2027", st ? fmt(st.year.raids || 0) : "–"],
    ["Follower since", st?.follower_since ? new Date(st.follower_since).getFullYear() : "–"],
    ["Sub months", fmt(st?.sub_months)],
  ] : SPECIAL_ROWS[card.id] || [["Special card", ""], ["", ""], ["", ""]];
  if (p?.memorial) rows.forEach((r) => (r[1] = "∞"));
  return `<div class="card t${card.tier}"><div class="in">
    <div class="head"><div class="set">YEAR OF ATLANTIS<small>${p ? (p.id === STREAMER ? "Streamer Card" : "Viewer Card") : "Special Card"} · 2027</small></div><div class="emb"><img src="img/trident.png" alt=""></div></div>
    <div class="pic"><img src="${esc(card.image)}" alt="${esc(name)}" loading="lazy"></div>
    <div class="name chrome">${esc(name)}</div><div class="sub">${esc(sub || "")}</div>
    <table>${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join("")}</table>
    <div class="foot"><span>cards.daedalcraft.com</span><span></span></div>
    <div class="rar"><img src="img/${STAR[card.tier]}.png" alt=""><b>${TIERS[card.tier]}</b></div>
  </div></div>`;
}
export const backHTML = () => `<div class="card back"><div class="in"><div class="rb"></div><img class="logo" src="img/logo.png" alt=""><div class="q">?</div><div class="t chrome">Daedal<br>Cards</div><div class="s">YEAR OF ATLANTIS · 2027</div><div class="rb"></div></div></div>`;

