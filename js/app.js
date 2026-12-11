const { createClient } = window.supabase;
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
const TIERS = { 1: "Common", 2: "Rare", 3: "Epic", 4: "Legendary", 5: "Unique" };
const STAR = { 1: "sf_normal", 2: "sf_rare", 3: "sf_epic", 4: "sf_legend", 5: "sf_legend" };
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => (n == null ? "–" : Number(n).toLocaleString("de-CH"));

let session = null, me = null, data = null;

// ---------- Daten ----------
async function loadBase() {
  if (data) return data;
  const [p, c] = await Promise.all([
    sb.from("persons").select("*").order("nr"),
    sb.from("cards").select("*").order("tier"),
  ]);
  const persons = Object.fromEntries((p.data || []).map((x) => [x.id, x]));
  const logins = (p.data || []).map((x) => x.twitch_login).filter(Boolean);
  let stats = {};
  if (logins.length) {
    const v = await sb.from("viewers").select("login, viewer_stats(*)").in("login", logins);
    for (const r of v.data || []) stats[r.login] = r.viewer_stats;
  }
  data = { persons, cards: c.data || [], stats };
  return data;
}

async function loadCollection(twitchId) {
  const r = await sb.from("collection").select("card_id,count").eq("twitch_id", twitchId);
  return Object.fromEntries((r.data || []).map((x) => [x.card_id, x.count]));
}

// ---------- Karten-HTML ----------
function cardHTML(card) {
  const p = card.person_id ? data.persons[card.person_id] : null;
  const name = p ? p.name : card.title;
  const sub = p ? p.subtitle : card.subtitle;
  const nr = p ? "V/" + String(p.nr).padStart(2, "0") : "★";
  const st = p && p.twitch_login ? data.stats[p.twitch_login] : null;
  const rows = p ? [
    ["Watchtime", st ? Math.round(st.watch_minutes / 60) + " h" : "–"],
    ["Chat messages", fmt(st?.chat_messages)],
    ["Streams watched", fmt(st?.streams_watched)],
    ["Follower since", st?.follower_since ? new Date(st.follower_since).getFullYear() : "–"],
    ["Sub months", fmt(st?.sub_months)],
    ["Raids joined", fmt(st?.raids_joined)],
  ] : [["Special card", ""], ["", ""], ["", ""]];
  return `<div class="card t${card.tier}"><div class="in">
    <div class="head"><div class="num">${nr}</div><div class="set">YEAR OF ATLANTIS<small>${p ? "Viewer Card" : "Special Card"} · 2027</small></div><div class="emb"><img src="img/trident.png" alt=""></div></div>
    <div class="pic"><img src="${esc(card.image)}" alt="${esc(name)}" loading="lazy"></div>
    <div class="name chrome">${esc(name)}</div><div class="sub">${esc(sub || "")}</div>
    <table>${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join("")}</table>
    <div class="foot"><span>cards.daedalcraft.com</span><span></span></div>
    <div class="rar"><img src="img/${STAR[card.tier]}.png" alt=""><b>${TIERS[card.tier]}</b></div>
  </div></div>`;
}
const backHTML = () => `<div class="card back"><div class="in"><div class="rb"></div><img class="logo" src="img/logo.png" alt=""><div class="q">?</div><div class="t chrome">Daedal<br>Cards</div><div class="s">YEAR OF ATLANTIS · 2027</div><div class="rb"></div></div></div>`;

function showCard(card) {
  const k = Math.min(1, (innerHeight - 40) / 630, (innerWidth - 30) / 420);
  const m = $("#modal");
  m.innerHTML = `<div class="cw" style="--k:${k}">${cardHTML(card)}</div>`;
  m.hidden = false;
  m.onclick = () => (m.hidden = true);
}
function toast(t) {
  const d = document.createElement("div");
  d.className = "toast"; d.textContent = t; document.body.append(d);
  setTimeout(() => d.remove(), 3500);
}

// ---------- Kopfzeile ----------
function renderMe() {
  const el = $("#me");
  if (me) {
    el.innerHTML = `${me.avatar_url ? `<img src="${esc(me.avatar_url)}" alt="">` : ""}<span>${esc(me.display_name)}</span><button class="btn ghost" id="logout">Logout</button>`;
    $("#logout").onclick = async () => { await sb.auth.signOut(); location.hash = "#/"; location.reload(); };
  } else {
    el.innerHTML = `<button class="btn" id="login">Mit Twitch einloggen</button>`;
    $("#login").onclick = login;
  }
}
async function login() {
  await sb.auth.signInWithOAuth({ provider: "twitch", options: { redirectTo: location.origin + location.pathname } });
}

// ---------- Ansichten ----------
async function viewCollection(login) {
  await loadBase();
  let owner = me, own = true;
  if (login && (!me || login.toLowerCase() !== me.login)) {
    const r = await sb.from("viewers").select("*").eq("login", login.toLowerCase()).maybeSingle();
    owner = r.data; own = false;
    if (!owner) { $("#view").innerHTML = `<p class="center muted">Zuschauer „${esc(login)}“ hat noch keine Karten.</p>`; return; }
  }
  const coll = owner ? await loadCollection(owner.twitch_id) : {};
  const visible = data.cards.filter((c) => !c.secret || coll[c.id]);
  const owned = visible.filter((c) => coll[c.id] > 0);
  const total = Object.values(coll).reduce((a, b) => a + b, 0);
  const dupes = (t) => data.cards.filter((c) => c.tier === t).reduce((a, c) => a + Math.max(0, (coll[c.id] || 0) - 1), 0);

  let html = "";
  if (!owner) {
    html += `<div class="login"><h2 style="margin-top:0">Deine Atlantis-Sammlung</h2><p class="muted">Logge dich mit Twitch ein, um deine Karten zu sehen. Karten ziehst du im Stream mit Kanalpunkten, Bits oder Sub-Geschenken.</p><button class="btn" id="login2">Mit Twitch einloggen</button></div>`;
  } else {
    html += `<h2>${own ? "Meine Sammlung" : "Sammlung von " + esc(owner.display_name)}</h2>
      <div class="stats"><div class="stat"><b>${owned.length} / ${data.cards.filter((c) => !c.secret && c.tier < 5).length}</b><span>verschiedene Karten</span></div>
      <div class="stat"><b>${total}</b><span>Karten insgesamt</span></div>
      ${[1, 2, 3, 4].map((t) => `<div class="stat"><b>${visible.filter((c) => c.tier === t && coll[c.id]).length}</b><span>${TIERS[t]}</span></div>`).join("")}</div>`;
    if (own) {
      html += `<h2>Aufwerten</h2><div class="upg">${[1, 2, 3].map((t) => `<div><b>${TIERS[t]} → ${TIERS[t + 1]}</b><p>${dupes(t)} Doppelte · 5 Doppelte ergeben 1 zufällige ${TIERS[t + 1]}-Karte. Deine erste Karte jeder Person bleibt.</p><button class="btn green" data-up="${t}" ${dupes(t) < 5 ? "disabled" : ""}>Aufwerten</button></div>`).join("")}</div>`;
    }
  }
  html += `<div class="tabs">${["Alle", 1, 2, 3, 4].map((t, i) => `<button data-t="${i ? t : 0}" class="${i ? "" : "on"}">${i ? TIERS[t] : "Alle"}</button>`).join("")}</div><div class="grid" id="grid"></div>`;
  $("#view").innerHTML = html;
  $("#login2")?.addEventListener("click", login);

  const draw = (t) => {
    const list = visible.filter((c) => !t || c.tier === t).sort((a, b) => a.tier - b.tier || (data.persons[a.person_id]?.nr ?? 99) - (data.persons[b.person_id]?.nr ?? 99));
    $("#grid").innerHTML = list.map((c) => {
      const n = coll[c.id] || 0;
      const p = data.persons[c.person_id];
      return `<div class="slot ${n ? "" : "missing"}" data-id="${c.id}"><div class="cw">${n ? cardHTML(c) : backHTML()}</div>${n > 1 ? `<span class="cnt">×${n}</span>` : ""}<div class="lbl">${n ? esc(p?.name || c.title) : "???"} · ${TIERS[c.tier]}</div></div>`;
    }).join("");
  };
  draw(0);
  document.querySelectorAll(".tabs button").forEach((b) => b.onclick = () => {
    document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
    draw(+b.dataset.t);
  });
  $("#grid").onclick = (e) => {
    const s = e.target.closest(".slot"); if (!s || s.classList.contains("missing")) return;
    showCard(data.cards.find((c) => c.id === s.dataset.id));
  };
  document.querySelectorAll("[data-up]").forEach((b) => b.onclick = async () => {
    b.disabled = true;
    const r = await sb.rpc("upgrade", { p_tier: +b.dataset.up });
    if (r.error) { toast(r.error.message); b.disabled = false; return; }
    const card = data.cards.find((c) => c.id === r.data.card_id);
    await viewCollection();
    if (card) showCard(card);
    toast("Neue " + TIERS[card?.tier] + "-Karte!");
  });
}

async function viewLeaderboard() {
  const r = await sb.from("leaderboard").select("*").order("score", { ascending: false }).limit(100);
  const rows = r.data || [];
  $("#view").innerHTML = `<h2>Cardleader</h2><p class="muted">Punkte: Common 1 · Rare 3 · Epic 10 · Legendary 25 · Unique 50 (jede Karte zählt einmal).</p>
  ${rows.length ? `<table class="lb"><tr><th>#</th><th>Zuschauer</th><th>Karten</th><th>Punkte</th></tr>${rows.map((x, i) => `<tr><td>${i + 1}</td><td><a href="#/u/${esc(x.login)}">${x.avatar_url ? `<img src="${esc(x.avatar_url)}" alt="">` : ""}${esc(x.display_name)}</a></td><td>${x.unique_cards}</td><td><b>${x.score}</b></td></tr>`).join("")}</table>` : `<p class="muted">Noch hat niemand Karten. Das ändert sich ab Silvester!</p>`}`;
}

function viewInfo() {
  $("#view").innerHTML = `<div class="info"><h2>So funktioniert's</h2><ul>
  <li><b>Common</b>: 100 Kanalpunkte (max. 10 pro Stream)</li>
  <li><b>Rare</b>: 250 Kanalpunkte (max. 5 pro Stream)</li>
  <li><b>Epic</b>: 100 Bits</li>
  <li><b>Legendary</b>: 5 Sub-Geschenke</li>
  <li>Bei jeder Ziehung hast du <b>5 % Chance</b> auf die nächsthöhere Stufe.</li>
  <li><b>Aufwerten</b>: 5 Doppelte einer Stufe ergeben 1 zufällige Karte der nächsten Stufe. Deine erste Karte jeder Person bleibt immer.</li>
  <li>Karten bleiben verdeckt, bis du sie gezogen hast. Es gibt auch <b>geheime Karten</b> …</li>
  <li>Logge dich oben mit Twitch ein, um deine Sammlung zu sehen.</li></ul></div>`;
}

async function route() {
  const h = location.hash.replace(/^#\/?/, "");
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("on", (a.dataset.nav === "home" && (!h || h.startsWith("u/"))) || a.dataset.nav === h));
  if (h === "rangliste") return viewLeaderboard();
  if (h === "info") return viewInfo();
  if (h.startsWith("u/")) return viewCollection(decodeURIComponent(h.slice(2)));
  return viewCollection();
}

async function init() {
  const { data: s } = await sb.auth.getSession();
  session = s.session;
  if (session) {
    // nach dem Login kurz warten, bis der Datenbank-Trigger den Zuschauer verknüpft hat
    for (let i = 0; i < 5 && !me; i++) {
      const r = await sb.from("viewers").select("*").eq("user_id", session.user.id).maybeSingle();
      me = r.data;
      if (!me) await new Promise((r) => setTimeout(r, 600));
    }
  }
  renderMe();
  if (location.hash.startsWith("#access_token")) history.replaceState(null, "", location.pathname);
  await route();
}
addEventListener("hashchange", () => { if (!location.hash.startsWith("#access_token")) route(); });
init();
