const { createClient } = window.supabase;
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { viewLogbook, leaveLogbook } from "./logbuch.js";
import { TIERS, esc, cardHTML as renderCard, backHTML } from "./render.js";
const cardHTML = (c) => renderCard(c, data);

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (s) => document.querySelector(s);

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
    const v = await sb.from("viewers").select("login, viewer_stats(*), viewer_stats_year(year, watch_minutes)").in("login", logins);
    for (const r of v.data || []) stats[r.login] = { ...(r.viewer_stats || {}), year: (r.viewer_stats_year || []).find((y) => y.year === 2027)?.watch_minutes ?? 0 };
  }
  data = { persons, cards: c.data || [], stats };
  return data;
}

async function loadCollection(twitchId) {
  const r = await sb.from("collection").select("card_id,count").eq("twitch_id", twitchId);
  return Object.fromEntries((r.data || []).map((x) => [x.card_id, x.count]));
}

function showCard(card) { zoom(cardHTML(card)); }
function zoom(html) {
  const k = Math.min(1, (innerHeight - 40) / 630, (innerWidth - 30) / 420);
  const m = $("#modal");
  m.innerHTML = `<div class="cw" style="--k:${k}">${html}</div>`;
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
    html += `<div class="login"><h2 style="margin-top:0">Deine Atlantis-Sammlung</h2><p class="muted">Logge dich mit Twitch ein, um deine Karten zu sehen. Karten ziehst du im Stream mit Kanalpunkten, Bits oder Sub-Geschenken.</p><button class="btn" data-login>Mit Twitch einloggen</button></div>`;
  } else {
    html += `<h2>${own ? "Meine Sammlung" : "Sammlung von " + esc(owner.display_name)}</h2>
      <div class="stats"><div class="stat"><b>${owned.length} / ${data.cards.filter((c) => !c.secret && c.tier < 5).length}</b><span>verschiedene Karten</span></div>
      <div class="stat"><b>${total}</b><span>Karten insgesamt</span></div>
      ${[1, 2, 3, 4, 5].map((t) => `<div class="stat"><b>${visible.filter((c) => c.tier === t && coll[c.id]).length}</b><span>${TIERS[t]}</span></div>`).join("")}</div>`;
    if (own) {
      html += `<h2>Aufwerten</h2><div class="upg">${[1, 2, 3].map((t) => `<div><b>${TIERS[t]} → ${TIERS[t + 1]}</b><p>${dupes(t)} Doppelte · 5 Doppelte ergeben 1 zufällige ${TIERS[t + 1]}-Karte. Deine erste Karte jeder Person bleibt.</p><button class="btn green" data-up="${t}" ${dupes(t) < 5 ? "disabled" : ""}>Aufwerten</button></div>`).join("")}</div>`;
    }
  }
  html += `<div class="tabs">${["Alle", 1, 2, 3, 4, 5].map((t, i) => `<button data-t="${i ? t : 0}" class="${i ? "" : "on"}">${i ? TIERS[t] : "Alle"}</button>`).join("")}</div><div class="grid" id="grid"></div>`;
  $("#view").innerHTML = html;

  const slot = (c) => {
    const n = coll[c.id] || 0;
    const p = data.persons[c.person_id];
    return `<div class="slot ${n ? "" : "missing"}" data-id="${c.id}"><div class="cw">${n ? cardHTML(c) : backHTML()}</div>${n > 1 ? `<span class="cnt">×${n}</span>` : ""}<div class="lbl">${n ? esc(p?.name || c.title) : "???"} · ${TIERS[c.tier]}</div></div>`;
  };
  const uniqueBlock = () => {
    const u = visible.filter((c) => c.tier === 5);
    return `<div class="ublock"><h3 class="sec">Unique</h3><p class="muted">Einzigartige Karten, die es nur ein einziges Mal gibt (z. B. für Dreizack-Sieger) oder die geheim sind.</p>
      <div class="row4">${u.map(slot).join("")}<div class="slot missing"><div class="cw">${backHTML()}</div><div class="lbl">Trident Champion · bald</div></div></div></div>`;
  };
  const draw = (t) => {
    const nr = (c) => data.persons[c.person_id]?.nr ?? 99;
    if (!t) {
      const people = Object.values(data.persons).filter((p) => p.active !== false).sort((a, b) => a.nr - b.nr);
      $("#grid").innerHTML = people.map((p) => {
        const row = [1, 2, 3, 4].map((tt) => visible.find((c) => c.person_id === p.id && c.tier === tt)).filter(Boolean);
        const known = row.some((c) => coll[c.id]);
        return `<div class="prow"><div class="pname">${known ? esc(p.name) : "???"}</div><div class="row4">${row.map(slot).join("")}</div></div>`;
      }).join("") + uniqueBlock();
      $("#grid").className = "rows";
      return;
    }
    $("#grid").className = "grid";
    if (t === 5) { $("#grid").className = "rows"; $("#grid").innerHTML = uniqueBlock(); return; }
    $("#grid").innerHTML = visible.filter((c) => c.tier === t).sort((a, b) => nr(a) - nr(b)).map(slot).join("");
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
  $("#view").innerHTML = `<h2>Cardleader</h2><p class="muted">Punkte: Common 1 · Rare 3 · Epic 10 · Legendary 25 · Unique 50 (jede Karte zählt einmal). Klick auf einen Namen, um die Sammlung anzuschauen.</p>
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

// Giin 22.12.: Startseite ist für alle Daedals Logbuch. Daedal sieht nur Logbuch und Rangliste (und darüber andere Sammlungen),
// alle anderen nach dem Login zusätzlich ihre eigene Sammlung.
const isDaedal = () => me?.login === "daedalcraft";
function renderNav() {
  document.querySelector('[data-nav="sammlung"]').hidden = !me || isDaedal();
  document.querySelector('[data-nav="info"]').hidden = isDaedal();
}

async function route() {
  let h = location.hash.replace(/^#\/?/, "") || "logbuch";
  if (isDaedal() && ["sammlung", "info", "u/daedalcraft"].includes(h.toLowerCase())) h = "logbuch";
  const on = h.startsWith("u/") ? (me && h.slice(2).toLowerCase() === me.login ? "sammlung" : "rangliste") : h;
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("on", a.dataset.nav === on));
  if (h === "logbuch") return viewLogbook({ sb, me, view: $("#view"), zoom, toast });
  leaveLogbook();
  if (h === "rangliste") return viewLeaderboard();
  if (h === "info") return viewInfo();
  if (h.startsWith("u/")) return viewCollection(decodeURIComponent(h.slice(2)));
  if (h === "sammlung") return viewCollection();
  location.hash = "#/";
}

// Gesperrt bis 31.12.2026, 19:00 Schweizer Zeit (Giin 21.12.). Vorschau: ?vorschau=atlantis
// Früher offen nur mit dem Mod-Befehl "!freischalten atlantis" (wirkt ab 31.12., 10:05), den Stand kennt der Server.
const OPEN_AT = Date.parse("2026-12-31T18:00:00Z"), EARLY_AT = Date.parse("2026-12-31T09:05:00Z");
async function locked() {
  const q = new URLSearchParams(location.search);
  if (q.get("vorschau") === "atlantis") localStorage.setItem("dc_preview", "1");
  if (q.get("vorschau") === "aus") localStorage.removeItem("dc_preview");
  // Giin 13.12.: komplett gesperrt, auch keine Vorschau mehr
  localStorage.removeItem("dc_preview");
  if (Date.now() >= OPEN_AT) return false;
  if (Date.now() < EARLY_AT) return true;
  return (await sb.rpc("site_open")).data !== true;
}

async function init() {
  if (await locked()) {
    document.querySelector("nav").style.visibility = "hidden";
    $("#view").innerHTML = `<div class="center" style="padding:30px 10px"><p style="font-size:clamp(1rem,2.5vw,1.4rem);letter-spacing:.2em;text-transform:uppercase;color:#b9b9cc">Daedal Cards · bald hier</p>
      <p class="muted">Die Sammlung öffnet am 31. Dezember um 19 Uhr im Silvesterstream auf <a href="https://twitch.tv/daedalcraft">twitch.tv/daedalcraft</a>.</p><p id="cd" style="font-size:28px;font-weight:800"></p></div>`;
    const tick = () => {
      const s = Math.max(0, Math.floor((OPEN_AT - Date.now()) / 1000));
      $("#cd").textContent = `${Math.floor(s / 86400)} Tage ${String(Math.floor(s / 3600) % 24).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
      if (!s) location.reload();
    };
    tick(); setInterval(tick, 1000);
    setInterval(async () => { if (Date.now() >= EARLY_AT && !(await locked())) location.reload(); }, 20_000);
    return;
  }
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
  renderMe(); renderNav();
  if (location.hash.startsWith("#access_token")) history.replaceState(null, "", location.pathname);
  await route();
}
document.addEventListener("click", (e) => { if (e.target.closest("[data-login]")) login(); });
addEventListener("hashchange", () => { if (!location.hash.startsWith("#access_token")) route(); });
init();
