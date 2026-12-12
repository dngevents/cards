// Gemeinsame Darstellung der Karten (Website + OBS-Overlay)
export const TIERS = { 1: "Common", 2: "Rare", 3: "Epic", 4: "Legendary", 5: "Unique" };
const STAR = { 1: "sf_normal", 2: "sf_rare", 3: "sf_epic", 4: "sf_legend", 5: "sf_legend" };
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => (n == null ? "–" : Number(n).toLocaleString("de-CH"));

// data = { persons: {id: person}, stats: {login: viewer_stats} }
export function cardHTML(card, data) {

  const p = card.person_id ? data.persons[card.person_id] : null;
  const name = p ? p.name : card.title;
  const sub = p ? p.subtitle : card.subtitle;
  const nr = p ? "V/" + String(p.nr).padStart(2, "0") : "★";
  const st = p && p.twitch_login ? data.stats[p.twitch_login] : null;
  const rows = p ? [
    ["Watchtime total", st?.watch_minutes != null ? Math.round(st.watch_minutes / 60) + " h" : "–"],
    ["Watchtime 2027", st?.watch_minutes != null ? Math.round((st.year || 0) / 60) + " h" : "–"],
    ["Chat messages", fmt(st?.chat_messages)],
    ["Streams watched", fmt(st?.streams_watched)],
    ["Follower since", st?.follower_since ? new Date(st.follower_since).getFullYear() : "–"],
    ["Sub months", fmt(st?.sub_months)],
    ["Raids joined", fmt(st?.raids_joined)],
  ] : [["Special card", ""], ["", ""], ["", ""]];
  if (p?.memorial) rows.forEach((r) => (r[1] = "∞"));
  return `<div class="card t${card.tier}"><div class="in">
    <div class="head"><div class="num">${nr}</div><div class="set">YEAR OF ATLANTIS<small>${p ? "Viewer Card" : "Special Card"} · 2027</small></div><div class="emb"><img src="img/trident.png" alt=""></div></div>
    <div class="pic"><img src="${esc(card.image)}" alt="${esc(name)}" loading="lazy"></div>
    <div class="name chrome">${esc(name)}</div><div class="sub">${esc(sub || "")}</div>
    <table>${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join("")}</table>
    <div class="foot"><span>cards.daedalcraft.com</span><span></span></div>
    <div class="rar"><img src="img/${STAR[card.tier]}.png" alt=""><b>${TIERS[card.tier]}</b></div>
  </div></div>`;
}
export const backHTML = () => `<div class="card back"><div class="in"><div class="rb"></div><img class="logo" src="img/logo.png" alt=""><div class="q">?</div><div class="t chrome">Daedal<br>Cards</div><div class="s">YEAR OF ATLANTIS · 2027</div><div class="rb"></div></div></div>`;

