// Daedal's Logbook: das Buch auf der Website. Daten kommen fertig aus der Datenbank (logbook()),
// geheime Karten stehen erst nach ihrer Freischaltung darin.
import { TIERS, STAR, esc } from "./render.js";
import { LOG_EN } from "./en.js";

const SEASONS = ["Spring", "Summer", "Autumn", "Winter"], HOLIDAYS = ["Easter", "Summer Break", "Halloween", "Christmas"];
const CHAPTERS = [
  ["s", "I", "The Streams", "Hours, streaks and long nights at sea."],
  ["c", "II", "The Community", "Raids, new fish and a loyal crew."],
  ["k", "III", "The Cards", "What the crew finds in the deep."],
  ["g", "IV", "Secrets of the Deep", "You won't see them coming."],
];
const num = (v) => (typeof v === "number" ? String(v).replace(/\B(?=(\d{3})+(?!\d))/g, "'") : v);
const day = (t) => new Date(t).toLocaleDateString("de-CH", { timeZone: "Europe/Zurich", day: "2-digit", month: "2-digit", year: "numeric" });
const count = (a) => ({ tier: 4, holiday: 4, season: 5 }[a.kind] || 1);
export const tierOf = (a, k) => (a.kind === "tier" ? k : a.kind === "holiday" || (a.kind === "season" && k < 5) ? 2 : 5);
const nr = (n) => "A/" + String(n).padStart(2, "0");

const secretImg = {}; // Nummer -> Bild der freigeschalteten geheimen Karten
const imgOf = (a, k) => (a.secret ? secretImg[a.n] || "img/logo.png" : `img/logbuch/${a.n}-${k}.jpg`);

export function logName(a, k) {
  if (a.kind === "holiday") return HOLIDAYS[k - 1];
  if (a.kind === "season" && k < 5) return SEASONS[k - 1];
  return a.name;
}
function rows(a, k) {
  const at = a.unlocked[k], un = ["Unlocked", at ? day(at) : "–"];
  if (a.kind === "holiday") return [["Holiday", HOLIDAYS[k - 1]], ["Goal", "Live that day"], un, ["Cards drawn", a.parts[k - 1] ?? "–"]];
  if (a.kind === "season") return k === 5
    ? [["Goal", "All four seasons"], ["Seasons done", a.parts[4] ?? "0 / 4"], un]
    : [["Season", SEASONS[k - 1]], ["Goal", "10 streams"], ["Streams", a.parts[k - 1] ?? "0 / 10"], un];
  if (a.kind === "tier") {
    const g = a.goals[k - 1];
    const goal = a.unit === "level" ? "Level " + g : typeof g === "number" ? `${num(g)} ${a.unit}` : g;
    return [["Goal", goal], ["Tier", k + " / 4"], ["Progress", a.prog ?? "–"], un, ...a.extra].slice(0, 6);
  }
  return [un, ...(a.prog ? [["Progress", a.prog]] : []), ...a.extra].slice(0, 6);
}
export function logCard(a, k) {
  const t = tierOf(a, k), open = !!a.unlocked[k];
  const sub = a.kind === "holiday" ? "Holiday Haul · live on " + HOLIDAYS[k - 1] : a.kind === "season" && k < 5 ? "Ten streams in " + SEASONS[k - 1].toLowerCase() : a.sub;
  return `<div class="card logc t${t}${open ? "" : " locked"}"><div class="in">
    <div class="head"><div class="num">${nr(a.n)}</div><div class="set">YEAR OF ATLANTIS<small>Achievement Card · 2027</small></div><div class="emb"><img src="img/trident.png" alt=""></div></div>
    <div class="pic"><img ${a.secret ? `data-secret="${a.n}"` : ""} src="${esc(open ? imgOf(a, k) : `img/logbuch/grau/${a.n}-${k}.jpg`)}" alt="" loading="lazy">${open ? "" : `<div class="lk"><span>LOCKED</span></div>`}</div>
    <div class="name chrome">${esc(logName(a, k))}</div><div class="sub">${esc(sub)}</div>
    <table>${rows(a, k).map((r) => `<tr><td>${esc(r[0])}</td><td>${esc(num(r[1]))}</td></tr>`).join("")}</table>
    <div class="foot"><span>cards.daedalcraft.com</span><span>Daedal's Logbook</span></div>
    <div class="rar"><img src="img/${STAR[t]}.png" alt=""><b>${TIERS[t]}</b></div>
  </div></div>`;
}
const back = (l1, l2) => `<div class="card back logc"><div class="in"><img class="logo" src="img/logo.png" alt=""><div class="q">?</div><div class="t chrome">${l1}<br>${l2}</div><div class="s">YEAR OF ATLANTIS</div></div></div>`;
const cell = (a, k) => a.soon ? `<div class="cw">${back("Coming", "Soon")}</div>`
  : `<button class="lcard" data-n="${a.n}" data-k="${k}" aria-label="${esc(logName(a, k))}, ${TIERS[tierOf(a, k)]}, ${a.unlocked[k] ? "unlocked" : "locked"}"><div class="cw">${logCard(a, k)}</div></button>`;

// ---------- Seiten zusammenstellen ----------
function pages(book) {
  const P = [], toc = [];
  const four = (cells) => `<div class="c4">${cells.join("")}</div>`;
  const head = (c, title, text, en) => `<p class="chap">Chapter ${c[1]} · ${c[2]}</p><h3>${esc(title)}</h3><p class="cond">${esc(text)}${en ? `<i class="en" lang="en">${esc(en)}</i>` : ""}</p>`;
  for (const c of CHAPTERS) {
    const items = book.items.filter((a) => a.chapter === c[0] || (a.secret && c[0] === "g"));
    const own = items.filter((a) => !a.secret);
    toc.push({ c, at: P.length + 2 });
    const goals = (a) => (a.kind === "tier" && typeof a.goals[0] === "number" ? ` (${a.goals.map(num).join(" / ")})` : "");
    for (const a of own.filter((a) => a.kind !== "uniq")) P.push({ n: a.n, html: head(c, a.name, a.de + goals(a), LOG_EN[a.n]) + four([1, 2, 3, 4].map((k) => cell(a, k))) });
    const uniq = own.flatMap((a) => (a.kind === "uniq" ? [[a, 1]] : a.kind === "season" ? [[a, 5]] : []));
    for (let i = 0; i < uniq.length; i += 4) P.push({ n: uniq[i][0].n, html: head(c, "Unique", c[3]) + four(uniq.slice(i, i + 4).map(([a, k]) => cell(a, k))) });
    if (c[0] === "g") {
      const found = items.filter((a) => a.secret).sort((a, b) => (b.n === 62) - (a.n === 62) || a.unlocked[1].localeCompare(b.unlocked[1]));
      const cells = [...found.map((a) => cell(a, 1)), ...Array(book.secrets_left).fill(`<div class="cw">${back("Secret", "Achievement")}</div>`)];
      for (let i = 0; i < cells.length; i += 4) P.push({ n: found[i]?.n, secret: true, html: head(c, "Hidden cards", "Bleiben verdeckt, bis sie passieren.", "Stay hidden until they happen.") + four(cells.slice(i, i + 4)) });
    }
  }
  const all = book.items.filter((a) => !a.soon);
  const have = all.reduce((s, a) => s + Object.keys(a.unlocked).length, 0);
  const total = book.items.reduce((s, a) => s + count(a), 0) + book.secrets_left;
  const contents = `<p class="chap">Property of</p><h3 class="owner">Captain Daedal</h3>
    <p class="chap gap">Contents</p><ol class="toc">${toc.map(({ c, at }) => `<li><button data-go="${at}"><span>${c[1]}. ${c[2]}</span><i></i><b>${at}</b></button></li>`).join("")}</ol>
    <div class="have"><b>${have} / ${total}</b><span>cards unlocked</span><div class="bar"><i style="width:${(100 * have) / total}%"></i></div></div>
    <p class="hand">${book.started ? "This book writes itself. Some pages are hidden deep below the surface..." : "Still sealed. The first card appears when Captain Daedal opens his logbook live on stream."}</p>`;
  const list = [{ cover: 1 }, { html: contents }, ...P];
  if (list.length % 2 === 0) list.push({ html: `<div class="fin"><p class="hand">To be continued...</p></div>` });
  list.push({ back: 1 });
  return list;
}

// ---------- Umblättern ----------
let ac = null, muted = localStorage.getItem("lbMute") === "1";
function flipSound() {
  if (muted) return;
  try {
    ac = ac || new AudioContext();
    const t = ac.currentTime, dur = 0.42, b = ac.createBuffer(1, ac.sampleRate * dur, ac.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (Math.random() < 0.04 ? 1 : 0.45) * Math.pow(Math.sin(Math.PI * Math.min(1, (i / d.length) * 1.15)), 1.4) || 0;
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = b; f.type = "bandpass"; f.Q.value = 0.8; g.gain.value = 0.35;
    f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(3800, t + dur * 0.55); f.frequency.exponentialRampToValueAtTime(1500, t + dur);
    s.connect(f).connect(g).connect(ac.destination); s.start(t);
  } catch { /* ohne Ton */ }
}

let timer = null, cleanup = null;
export function leaveLogbook() { clearInterval(timer); cleanup?.(); cleanup = null; document.body.classList.remove("logbook"); }

export async function viewLogbook({ sb, me, view, zoom, toast }) {
  leaveLogbook();
  document.body.classList.add("logbook");
  const load = async () => (await sb.rpc("logbook")).data;
  let book = await load();
  if (!document.body.classList.contains("logbook")) return; // inzwischen weggeklickt
  if (!book?.open) { view.innerHTML = `<p class="center muted">Das Logbuch ist gerade nicht erreichbar. Bitte später nochmals versuchen.<i class="en" lang="en">The logbook can't be reached right now. Please try again later.</i></p>`; return; }

  let first = false;
  if (me && !book.started) { // nur beim Kanal-Konto und nur live wirksam, prüft der Server
    first = (await sb.rpc("logbook_opened")).data === true;
    if (first) book = await load();
  }
  const loadSecrets = async () => {
    await Promise.all(book.items.filter((a) => a.secret && !secretImg[a.n]).map(async (a) => {
      const r = await sb.rpc("logbook_image", { p_n: a.n });
      if (r.data) secretImg[a.n] = r.data;
    }));
    view.querySelectorAll("[data-secret]").forEach((i) => { if (secretImg[i.dataset.secret]) i.src = secretImg[i.dataset.secret]; });
  };

  let P = pages(book), cur = 0, single = false;
  view.innerHTML = `<div class="lbstage" id="lbstage"></div>
    <div class="lbnav"><button class="lbbtn" id="lbprev" aria-label="Previous page">‹</button><span id="lbpos" aria-live="polite"></span><button class="lbbtn" id="lbnext" aria-label="Next page">›</button><button class="lbbtn" id="lbsnd" aria-label="Page sound"></button></div>`;
  const stage = view.querySelector("#lbstage"), $ = (id) => view.querySelector("#" + id);

  const face = (p, i, side) => p.cover ? `<div class="face cover ${side}" role="button" tabindex="0" aria-label="Open the logbook"><span>Tap to open</span></div>`
    : p.back ? `<div class="face backcover ${side}"></div>`
    : `<div class="face pg ${side}" data-i="${i}">${p.html}<span class="pno">${i}</span></div>`;
  // cur = aktuelle Seite; im Buch liegt links immer eine ungerade Seite (1, 3, ...)
  const leaves = () => P.length / 2;
  const flipped = () => Math.ceil(cur / 2);
  function build() {
    single = innerWidth < 760;
    const h = innerHeight - (single ? 110 : 190);
    const w = Math.max(250, Math.min(single ? innerWidth - 24 : (innerWidth - 60) / 2, h / 1.36, 620));
    stage.style.setProperty("--w", w + "px"); stage.style.setProperty("--k", ((w * 0.335) / 420).toFixed(4));
    stage.classList.toggle("single", single);
    if (single) return draw(true);
    stage.innerHTML = `<div class="book">${Array.from({ length: leaves() }, (_, i) => `<div class="leaf">${face(P[2 * i], 2 * i, "front")}${face(P[2 * i + 1], 2 * i + 1, "rear")}</div>`).join("")}</div>`;
    draw(true);
  }
  function draw(silent) {
    if (single) stage.innerHTML = face(P[cur], cur, "only");
    else {
      const f = flipped();
      stage.querySelectorAll(".leaf").forEach((l, i) => {
        l.classList.toggle("flipped", i < f); l.style.zIndex = i < f ? i + 1 : leaves() - i;
        const near = Math.abs(i - f + 0.5) < 2.6; // nur Blätter in der Nähe zeichnen, sonst ruckelt es
        l.classList.toggle("far", !near); l.inert = !(i === f || i === f - 1);
      });
      const b = stage.querySelector(".book");
      b.classList.toggle("closed", f === 0); b.classList.toggle("end", f === leaves());
    }
    $("lbprev").disabled = cur === 0; $("lbnext").disabled = cur >= P.length - 1;
    const l = single ? cur : 2 * flipped() - 1;
    $("lbpos").textContent = cur === 0 ? "Cover" : cur >= P.length - 1 ? "The end" : single ? `Page ${cur}` : `Pages ${l}–${Math.min(l + 1, P.length - 2)}`;
    if (!silent) flipSound();
  }
  const go = (i) => { i = Math.max(0, Math.min(P.length - 1, i)); if (i !== cur) { cur = i; draw(); } };
  const step = (d) => go(single ? cur + d : cur === 0 && d > 0 ? 1 : (2 * (flipped() + d) - 1));
  const show = (a, k) => zoom(logCard(a, k));

  stage.onclick = (e) => {
    const t = e.target.closest("[data-go]"); if (t) return go(+t.dataset.go);
    if (e.target.closest(".cover")) return go(1);
    const c = e.target.closest(".lcard"); if (c) show(book.items.find((a) => a.n === +c.dataset.n), +c.dataset.k);
  };
  $("lbprev").onclick = () => step(-1); $("lbnext").onclick = () => step(1);
  const snd = () => { $("lbsnd").textContent = muted ? "🔇" : "🔊"; $("lbsnd").setAttribute("aria-pressed", String(!muted)); };
  $("lbsnd").onclick = () => { muted = !muted; localStorage.setItem("lbMute", muted ? "1" : "0"); snd(); }; snd();
  const key = (e) => {
    if (!document.querySelector("#modal").hidden) return;
    if (e.key === "ArrowRight") step(1); else if (e.key === "ArrowLeft") step(-1);
    else if ((e.key === "Enter" || e.key === " ") && e.target.closest?.(".cover")) { e.preventDefault(); go(1); }
  };
  let x0 = null;
  stage.ontouchstart = (e) => (x0 = e.touches[0].clientX);
  stage.ontouchend = (e) => { const d = e.changedTouches[0].clientX - (x0 ?? 0); if (x0 !== null && Math.abs(d) > 50) step(d < 0 ? 1 : -1); x0 = null; };
  let rs; const resize = () => { clearTimeout(rs); rs = setTimeout(build, 150); };
  addEventListener("keydown", key); addEventListener("resize", resize);
  cleanup = () => { removeEventListener("keydown", key); removeEventListener("resize", resize); clearTimeout(rs); };

  const reveal = async () => { // der grosse Moment: A/62 aufschlagen
    const i = P.findIndex((p) => p.secret), a = book.items.find((x) => x.n === 62);
    await loadSecrets();
    setTimeout(() => go(i), 700);
    if (a) setTimeout(() => { show(a, 1); toast('Erste Logbuch-Karte freigeschaltet!<i class="en" lang="en">First logbook card unlocked!</i>'); }, 2200);
  };
  build(); loadSecrets();
  if (first) reveal();
  timer = setInterval(async () => {
    const neu = await load(); if (!neu?.open) return;
    const started = !book.started && neu.started, changed = JSON.stringify(neu) !== JSON.stringify(book);
    if (!changed) return;
    book = neu; P = pages(book); cur = Math.min(cur, P.length - 1); build(); loadSecrets();
    if (started) reveal();
  }, 30_000);
}
