const APP_VERSION = "1.0.6 beta";
const STORAGE_KEY = "localwatch_prefs_v1";
const LEGACY_STORAGE_KEY = "civigo_prefs_v1";
const THEME_KEY = "localwatch_theme_v1";
const LEGACY_THEME_KEY = "civigo_theme_v1";
const ASSET_VER = "106";

const FALLBACK_JST = [
  { id: "MNR", name: "Miasto Nowa Ruda", short: "M. Nowa Ruda", kind: "miasto" },
  { id: "GNR", name: "Gmina Nowa Ruda", short: "Gm. Nowa Ruda", kind: "gmina" },
  { id: "RAD", name: "Radków", short: "Radków", kind: "gmina" },
  { id: "PKL", name: "Powiat Kłodzki", short: "Pow. Kłodzki", kind: "powiat" }
];

const MODULE_LABELS = {
  entries: "Wpisy (BIP / eSesja)",
  events: "Terminarz",
  roads: "Drogi i ZUD",
  alerts: "Alerty"
};

function createDefaultState() {
  return {
    activeView: "resident",
    resident: {
      defaultJst: ["MNR", "PKL"],
      modules: {
        entries: { enabled: true, inherit: true, jst: [] },
        events:  { enabled: true, inherit: true, jst: [] },
        roads:   { enabled: true, inherit: false, jst: ["MNR"] },
        alerts:  { enabled: true, inherit: true, jst: [] }
      }
    },
    tourist: {
      currentJst: "MNR",
      regionLabel: "Miasto Nowa Ruda",
      outsideRegion: false,
      coords: null,
      modules: {
        entries: { enabled: false, inherit: false, jst: [] },
        events:  { enabled: true,  inherit: false, jst: ["MNR"] },
        roads:   { enabled: true,  inherit: false, jst: ["MNR"] },
        alerts:  { enabled: true,  inherit: false, jst: ["MNR"] }
      }
    }
  };
}

function mergeState(raw) {
  const base = createDefaultState();
  if (!raw || typeof raw !== "object") return base;

  const activeView = raw.activeView === "tourist" ? "tourist" : "resident";
  const resRaw = raw.resident || {};
  const turRaw = raw.tourist || {};

  const resident = {
    defaultJst: Array.isArray(resRaw.defaultJst) ? resRaw.defaultJst.slice() : base.resident.defaultJst.slice(),
    modules: {}
  };

  const turModules = {};
  for (const key of Object.keys(base.resident.modules)) {
    const rm = (resRaw.modules && resRaw.modules[key]) || {};
    resident.modules[key] = {
      enabled: typeof rm.enabled === "boolean" ? rm.enabled : base.resident.modules[key].enabled,
      inherit: typeof rm.inherit === "boolean" ? rm.inherit : base.resident.modules[key].inherit,
      jst: Array.isArray(rm.jst) ? rm.jst.slice() : base.resident.modules[key].jst.slice()
    };

    const tm = (turRaw.modules && turRaw.modules[key]) || {};
    turModules[key] = {
      enabled: typeof tm.enabled === "boolean" ? tm.enabled : base.tourist.modules[key].enabled,
      inherit: false,
      jst: Array.isArray(tm.jst) ? tm.jst.slice() : base.tourist.modules[key].jst.slice()
    };
  }

  return {
    activeView,
    resident,
    tourist: {
      currentJst: typeof turRaw.currentJst === "string" ? turRaw.currentJst : base.tourist.currentJst,
      regionLabel: typeof turRaw.regionLabel === "string" ? turRaw.regionLabel : base.tourist.regionLabel,
      outsideRegion: Boolean(turRaw.outsideRegion),
      coords: turRaw.coords && typeof turRaw.coords === "object" ? turRaw.coords : null,
      modules: turModules
    }
  };
}

function loadState() {
  try {
    const rawStr = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    const saved = JSON.parse(rawStr || "null");
    return mergeState(saved);
  } catch {
    return createDefaultState();
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

let config = { jst: FALLBACK_JST.slice() };
let boundaries = null;
let boundariesLoaded = false;
let state = loadState();
let suggestedMatch = null;
let lastMainTab = "entries";
let currentTab = "entries";

let deferredInstallPrompt = null;
let feedData = { items: [], events: [], sources: [], updatedAt: null };
let activeJstFilter = "ALL";
let searchQuery = "";

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeUrl(url) {
  const s = String(url || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s) || s.startsWith("./") || s.startsWith("/")) return s;
  return "";
}

function getJstMeta(id) {
  return config.jst.find((j) => j.id === id) || { id, name: id, short: id };
}

function formatJstList(ids) {
  if (!ids || !ids.length) return "brak";
  return ids.map((id) => getJstMeta(id).short || id).join(", ");
}

function getEffectiveJst(moduleKey) {
  if (state.activeView === "tourist") {
    const mod = state.tourist.modules[moduleKey];
    if (!mod || !mod.enabled) return [];
    if (mod.jst.length) return mod.jst.slice();
    return state.tourist.outsideRegion ? [] : [state.tourist.currentJst];
  }

  const mod = state.resident.modules[moduleKey];
  if (!mod || !mod.enabled) return [];
  return mod.inherit ? state.resident.defaultJst.slice() : mod.jst.slice();
}

// --- Motyw ---
function applyTheme(theme) {
  const next = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", next);
  const meta = document.getElementById("metaThemeColor");
  if (meta) meta.setAttribute("content", next === "dark" ? "#07111c" : "#0e243d");
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {}
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme");
  applyTheme(current === "dark" ? "light" : "dark");
}

// --- Granice JST (Point-in-Polygon) ---
function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const denom = yj - yi;
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (Math.abs(denom) < 1e-12 ? 1e-12 : denom) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygon(lon, lat, coords) {
  if (!Array.isArray(coords) || !coords.length) return false;
  if (!pointInRing(lon, lat, coords[0])) return false;
  for (let i = 1; i < coords.length; i++) {
    if (pointInRing(lon, lat, coords[i])) return false;
  }
  return true;
}

function matchBoundary(lat, lon) {
  if (!boundaries || !Array.isArray(boundaries.features)) return null;
  const order = { miasto: 0, gmina: 1, powiat: 2 };
  const sorted = boundaries.features
    .slice()
    .sort((a, b) => (order[a.properties?.kind] ?? 9) - (order[b.properties?.kind] ?? 9));

  for (const feature of sorted) {
    const geom = feature.geometry;
    const props = feature.properties || {};
    if (!geom || !props.jst) continue;
    if (geom.type === "Polygon" && pointInPolygon(lon, lat, geom.coordinates)) return props;
    if (
      geom.type === "MultiPolygon" &&
      Array.isArray(geom.coordinates) &&
      geom.coordinates.some((poly) => pointInPolygon(lon, lat, poly))
    ) {
      return props;
    }
  }
  return null;
}

async function loadBoundaries(force = false) {
  if (boundariesLoaded && !force) return boundaries;
  try {
    const res = await fetch(`./data/boundaries.geojson?v=${ASSET_VER}`, { cache: "no-store" });
    if (res.ok) boundaries = await res.json();
  } catch {
    boundaries = null;
  }
  boundariesLoaded = true;
  return boundaries;
}

function showGpsBanner(title, sub) {
  const banner = document.getElementById("gpsSuggestBanner");
  if (!banner) return;
  document.getElementById("gpsSuggestTitle").textContent = title;
  document.getElementById("gpsSuggestSub").textContent = sub;
  banner.classList.remove("hidden");
}

function hideGpsBanner() {
  document.getElementById("gpsSuggestBanner")?.classList.add("hidden");
}

async function detectGps() {
  const btn = document.getElementById("btnGpsDetect");
  if (!navigator.geolocation) {
    setStatus("Przeglądarka nie obsługuje GPS.");
    return;
  }
  if (btn) btn.disabled = true;
  setStatus("Sprawdzam lokalizację GPS…");
  await loadBoundaries();

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (btn) btn.disabled = false;
      const { latitude: lat, longitude: lon } = pos.coords;
      const hit = matchBoundary(lat, lon);
      state.tourist.coords = { lat: Number(lat.toFixed(5)), lon: Number(lon.toFixed(5)) };

      if (hit) {
        const jstId = hit.jst;
        const jstName = hit.name || getJstMeta(jstId).name;
        const home = state.resident.defaultJst;

        if (state.activeView === "resident" && !home.includes(jstId)) {
          suggestedMatch = { id: jstId, name: jstName, outside: false };
          showGpsBanner(
            `Wykryto: ${jstName}`,
            "Jesteś poza swoimi domyślnymi JST. Przełączyć na widok Turysty dla tej gminy?"
          );
          setStatus(`GPS: ${jstName}`);
        } else {
          state.tourist.currentJst = jstId;
          state.tourist.regionLabel = jstName;
          state.tourist.outsideRegion = false;
          saveState();
          setStatus(`GPS: ${jstName}`);
          render();
        }
        return;
      }

      suggestedMatch = { id: "POZA_POWIATEM", name: "Poza Powiatem Kłodzkim", outside: true };
      showGpsBanner(
        "Poza Powiatem Kłodzkim",
        `Współrzędne ${lat.toFixed(4)}, ${lon.toFixed(4)}. Aplikacja obejmuje wyłącznie gminy Powiatu Kłodzkiego.`
      );
      setStatus("GPS: poza Powiatem Kłodzkim");
    },
    (err) => {
      if (btn) btn.disabled = false;
      setStatus(err && err.code === 1 ? "Brak zgody na lokalizację GPS." : "Nie udało się pobrać pozycji GPS.");
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
  );
}

// --- PWA instalacja, udostępnianie, powiadomienia, aktualizacja ---
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  document.getElementById("installBanner")?.classList.remove("hidden");
});

async function triggerInstall() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice.catch(() => {});
    deferredInstallPrompt = null;
    document.getElementById("installBanner")?.classList.add("hidden");
    return;
  }
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  alert(
    isIos
      ? "Na iPhonie/iPadzie: kliknij Udostępnij → Dodaj do ekranu początkowego."
      : "Otwórz menu przeglądarki (⋮) → Zainstaluj aplikację lub Dodaj do ekranu głównego."
  );
}

async function shareApp() {
  const url = window.location.href;
  if (navigator.share) {
    try { await navigator.share({ title: "LocalWatch (beta)", url }); return; } catch {}
  }
  await navigator.clipboard?.writeText(url).catch(() => {});
  setStatus("Skopiowano link do schowka");
}

async function testLocalAlert() {
  if (!("Notification" in window)) return alert("Przeglądarka nie obsługuje powiadomień.");
  const perm = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (perm !== "granted") return alert("Brak zgody na powiadomienia.");
  const reg = await navigator.serviceWorker?.ready;
  if (reg?.showNotification) {
    reg.showNotification("LocalWatch (beta)", { body: "Test powiadomienia lokalnego działa.", icon: "./icon-192.png" });
  } else {
    new Notification("LocalWatch (beta)", { body: "Test powiadomienia lokalnego działa." });
  }
}

async function forceAppUpdate() {
  const btn = document.getElementById("btnForceUpdate");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Czyszczenie pamięci podręcznej…";
  }
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch {}
  window.location.reload();
}

// --- Dane (wyłącznie lokalne ./data/feed-full.json) ---
function mapCodeToJst(code) {
  const s = String(code || "").toUpperCase();
  if (s.includes("MNR") || s.includes("MIASTO")) return "MNR";
  if (s.includes("GNR") || s.includes("GMINA")) return "GNR";
  if (s.includes("RAD")) return "RAD";
  if (s.includes("PKL") || s.includes("POW")) return "PKL";
  return "MNR";
}

function mapSourceToJst(item) {
  const raw =
    item.s ||
    item.jst ||
    item.source_code ||
    item.sourceCode ||
    item.code ||
    item.source ||
    item.org ||
    item.unit ||
    "";
  return mapCodeToJst(raw);
}

function mapChannel(item) {
  const raw = String(
    item.mode || item.channel || item.type || item.s || item.source_code || item.source || ""
  ).toUpperCase();
  return raw.includes("ESESJA") || raw.includes("SESJ") || raw.startsWith("ES-") ? "ESESJA" : "BIP";
}

function getItemTitle(it) {
  return it.t || it.title || it.subject || it.name || it.heading || it.text || "Bez tytułu";
}

function getItemUrl(it) {
  return sanitizeUrl(it.u || it.url || it.link || it.href || it.sourceUrl || "");
}

function getItemDate(it) {
  return it.d || it.date || it.date_label || it.pubDate || it.published || it.publishedAt || it.created_at || "";
}

function isScheduledMeetingTitle(title) {
  const s = String(title || "").trim();
  if (!s) return false;
  if (/^(uchwa[łl][yaę]|protok[oó][łl]|wykaz(\s+(uchwa[łl]|g[łl]osowa[ńn]))?|wyniki\s+g[łl]osowa[ńn]|transmisj|nagranie|rejestr)/i.test(s)) {
    return false;
  }
  if (/\b(wykaz|lista|zestawienie|komplet)\b.*\bw\s+dniu\b.*\boku\b/i.test(s)) {
    return false;
  }
  return /(zawiadomieni[ea]\s+o\s+(sesj|posiedzeni|komisj)|zwo[łl]ani[eu]\s+sesj|porz[aą]dek\s+obrad|termin\s+(sesj|posiedzeni|komisj)|posiedzeni[ea]\s+komisj|informacj[aą]\s+o\s+posiedzeni|sesja\s+(rady|nadzwyczajna|zwyczajna|absolutoryjna|bud[żz]etowa))/i.test(s);
}

function parseEventDateObj(ev) {
  const nowYear = new Date().getFullYear();
  let y = 0, m = 0, d = 0, hh = 0, mm = 0, hasTime = false;

  const rawDate = String(getItemDate(ev) || "");
  const timeMatch = rawDate.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (timeMatch) {
    hh = Number(timeMatch[1]);
    mm = Number(timeMatch[2]);
    hasTime = true;
  }

  if (ev.iso && /^\d{4}-\d{2}-\d{2}$/.test(ev.iso)) {
    const parts = ev.iso.split("-").map(Number);
    [y, m, d] = parts;
  } else {
    const mDmy = rawDate.match(/(\d{1,2})\.(\d{1,2})\.(20\d{2})/);
    const mDm = rawDate.match(/(\d{1,2})\.(\d{1,2})\b/);
    const mYmd = rawDate.match(/(20\d{2})-(\d{1,2})-(\d{1,2})/);
    if (mDmy) {
      d = Number(mDmy[1]); m = Number(mDmy[2]); y = Number(mDmy[3]);
    } else if (mYmd) {
      y = Number(mYmd[1]); m = Number(mYmd[2]); d = Number(mYmd[3]);
    } else if (mDm) {
      d = Number(mDm[1]); m = Number(mDm[2]); y = nowYear;
    }
  }

  if (!y || !m || !d) return null;
  return { date: new Date(y, m - 1, d, hh, mm, 0, 0), hasTime };
}

function formatCountdown(targetDate) {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startTarget = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate()).getTime();
  const diffDays = Math.round((startTarget - startToday) / (24 * 60 * 60 * 1000));

  if (diffDays <= 0) return "Dzisiaj";
  if (diffDays === 1) return "Jutro";
  return `Za ${diffDays} dni`;
}

function toIcsDate(ev) {
  if (ev.iso && /^\d{4}-\d{2}-\d{2}$/.test(ev.iso)) {
    return ev.iso.replace(/-/g, "");
  }
  const d = String(getItemDate(ev) || "");
  const mDmy = d.match(/(\d{1,2})\.(\d{1,2})\.(20\d{2})/);
  if (mDmy) {
    return `${mDmy[3]}${mDmy[2].padStart(2, "0")}${mDmy[1].padStart(2, "0")}`;
  }
  const mYmd = d.match(/(20\d{2})-(\d{1,2})-(\d{1,2})/);
  if (mYmd) {
    return `${mYmd[1]}${mYmd[2].padStart(2, "0")}${mYmd[3].padStart(2, "0")}`;
  }
  return "20261230";
}

function normalizeFeedCollection(json) {
  const sources = Array.isArray(json.sources) ? json.sources : [];
  const sourceMap = new Map();
  for (const s of sources) {
    if (s && s.code) sourceMap.set(s.code, s);
  }

  const rawItems =
    (Array.isArray(json.items) && json.items) ||
    (Array.isArray(json.entries) && json.entries) ||
    (Array.isArray(json.records) && json.records) ||
    (Array.isArray(json.feed) && json.feed) ||
    [];

  const items = rawItems.map((it) => {
    const code = it.s || it.source_code || it.code || "";
    const src = sourceMap.get(code) || {};
    return {
      ...it,
      s: code || src.code || "",
      mode: it.mode || src.mode || "",
      u: it.u || it.url || it.link || src.url || ""
    };
  });

  const rawEvents =
    (Array.isArray(json.events) && json.events) ||
    (Array.isArray(json.sessions) && json.sessions) ||
    (Array.isArray(json.meetings) && json.meetings) ||
    [];

  const events = rawEvents.map((ev) => {
    const code = ev.s || ev.source_code || ev.code || "";
    const src = sourceMap.get(code) || {};
    return {
      ...ev,
      s: code || src.code || "",
      mode: ev.mode || src.mode || ""
    };
  });

  return {
    items,
    events,
    sources,
    updatedAt: json.updated_label || json.updatedAt || json.generatedAt || null
  };
}

async function loadFeed() {
  try {
    const res = await fetch(`./data/feed-full.json?v=${ASSET_VER}`, { cache: "no-store" });
    if (!res.ok) return;
    const json = await res.json();
    feedData = normalizeFeedCollection(json);
    if (feedData.updatedAt) {
      setStatus(`Aktualizacja: ${feedData.updatedAt}`);
    }
  } catch {}
}

function getItemsForAllowedJst() {
  const allowed = getEffectiveJst("entries");
  if (!allowed.length) return [];
  const q = searchQuery.trim().toLowerCase();
  return feedData.items.filter((item) => {
    const jstId = mapSourceToJst(item);
    if (!allowed.includes(jstId)) return false;
    const jstName = getJstMeta(jstId).name || "";
    const text = `${getItemTitle(item)} ${item.summary || ""} ${jstName}`.toLowerCase();
    return !q || text.includes(q);
  });
}

function getFilteredItems() {
  const allowed = getEffectiveJst("entries");
  if (!allowed.length) return [];
  if (activeJstFilter !== "ALL" && !allowed.includes(activeJstFilter)) {
    activeJstFilter = "ALL";
  }
  const base = getItemsForAllowedJst();
  if (activeJstFilter === "ALL") return base;
  return base.filter((item) => mapSourceToJst(item) === activeJstFilter);
}

function getFilteredEvents() {
  const allowed = getEffectiveJst("events");
  if (!allowed.length) return [];

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();

  const seen = new Set();
  const deduped = [];

  for (const ev of feedData.events) {
    const jst = mapSourceToJst(ev);
    if (!allowed.includes(jst)) continue;

    const title = getItemTitle(ev);
    if (!isScheduledMeetingTitle(title)) continue;

    const parsed = parseEventDateObj(ev);
    if (!parsed) continue;

    const isUpcoming = parsed.hasTime
      ? parsed.date.getTime() >= now.getTime() - 2 * 60 * 60 * 1000
      : parsed.date.getTime() >= startOfToday;

    if (!isUpcoming) continue;

    const titleKey = String(title || "")
      .replace(/\s*\.\.\.\s*$/, "")
      .trim()
      .toLowerCase();
    const dateKey = parsed.date.toISOString().slice(0, 10);
    const key = `${jst}|${titleKey}|${dateKey}`;
    if (seen.has(key)) continue;
    seen.add(key);

    deduped.push({ ev, parsed });
  }

  deduped.sort((a, b) => {
    const ta = a.parsed.date.getTime();
    const tb = b.parsed.date.getTime();
    if (ta !== tb) return ta - tb;
    return String(getItemTitle(a.ev)).localeCompare(String(getItemTitle(b.ev)), "pl");
  });

  return deduped.map((x) => x.ev);
}

  deduped.sort((a, b) => {
    const ta = a.parsed ? a.parsed.date.getTime() : Number.MAX_SAFE_INTEGER;
    const tb = b.parsed ? b.parsed.date.getTime() : Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    return String(getItemTitle(a.ev)).localeCompare(String(getItemTitle(b.ev)), "pl");
  });

  return deduped.map((x) => x.ev);
}

function getNextUpcomingEvent() {
  const events = getFilteredEvents();
  if (!events.length) return null;

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const candidates = [];

  for (const ev of events) {
    const title = getItemTitle(ev);
    if (!isScheduledMeetingTitle(title)) continue;

    const parsed = parseEventDateObj(ev);
    if (!parsed) continue;

    if (parsed.hasTime) {
      // Wydarzenie z godziną: pokazuj do 2h po starcie (np. trwa sesja)
      if (parsed.date.getTime() >= now.getTime() - 2 * 60 * 60 * 1000) {
        candidates.push({ ev, ...parsed });
      }
    } else {
      // Wydarzenie bez godziny: tylko ściśle przyszłe dni (od jutra)
      if (parsed.date.getTime() > startOfToday.getTime()) {
        candidates.push({ ev, ...parsed });
      }
    }
  }

  candidates.sort((a, b) => a.date.getTime() - b.date.getTime());
  return candidates[0] || null;
}

function exportEventsIcs(events) {
  if (!events.length) return alert("Brak pozycji do eksportu.");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//LocalWatch//PL"];
  events.slice(0, 30).forEach((ev, i) => {
    const dt = toIcsDate(ev);
    const title = String(getItemTitle(ev)).replace(/[,;\r\n]/g, " ");
    lines.push("BEGIN:VEVENT", `UID:localwatch-${i}@local`, `DTSTART;VALUE=DATE:${dt}`, `SUMMARY:${title}`, "END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "localwatch-terminarz.ics";
  a.click();
}

// --- Nawigacja i renderowanie ---
function setStatus(text) {
  const el = document.getElementById("lastUpdated");
  if (el) el.textContent = text;
}

function setView(view) {
  state.activeView = view === "tourist" ? "tourist" : "resident";
  saveState();
  syncViewButtons();
  render();
}

function syncViewButtons() {
  document.getElementById("viewResident")?.classList.toggle("active", state.activeView === "resident");
  document.getElementById("viewTourist")?.classList.toggle("active", state.activeView === "tourist");
}

function switchTab(tab) {
  if (tab !== "info") lastMainTab = tab;
  currentTab = tab;
  document.querySelectorAll(".nav-inner button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  document.getElementById("btnInfo")?.classList.toggle("active", tab === "info");
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tab}`);
  });
}

function renderNextMeetingCard() {
  const tabEl = document.getElementById("tab-entries");
  if (!tabEl) return;

  let box = document.getElementById("nextMeetingCard");
  if (!box) {
    box = document.createElement("div");
    box.id = "nextMeetingCard";
    tabEl.insertBefore(box, tabEl.firstChild);
  }

  const next = getNextUpcomingEvent();
  if (!next) {
    box.innerHTML = "";
    box.style.display = "none";
    return;
  }

  const { ev, date, hasTime } = next;
  const title = getItemTitle(ev);
  const jstName = getJstMeta(mapSourceToJst(ev)).name;
  const isKomisja = ev.k === "K" || /komisj/i.test(title);
  const kindLabel = isKomisja ? "NAJBLIŻSZA KOMISJA" : "NAJBLIŻSZA SESJA";
  const countdown = formatCountdown(date);
  const safeUrl = getItemUrl(ev);
  const dateText = getItemDate(ev);

  box.style.display = "block";
  box.innerHTML = `
    <div class="card" style="margin-bottom:14px;border-left:4px solid #c8102e">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.5px;color:#c8102e;text-transform:uppercase;margin-bottom:4px">
        ${escapeHtml(kindLabel)} • ${escapeHtml(jstName.toUpperCase())}
      </div>
      <div style="font-size:16px;font-weight:700;margin-bottom:4px;line-height:1.35">
        ${escapeHtml(title)}
      </div>
      <div style="font-size:13px;color:var(--muted);margin-bottom:10px">
        ${escapeHtml(dateText)}${dateText ? " • " : ""}${escapeHtml(jstName)}
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <span style="display:inline-block;background:#c8102e;color:#fff;font-size:12.5px;font-weight:700;padding:5px 10px;border-radius:8px">
          ${escapeHtml(countdown)}
        </span>
        ${safeUrl ? `<a class="item-link" style="margin:0" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">Otwórz źródło ↗</a>` : ""}
      </div>
    </div>
  `;
}

function renderJstChips(allowed, baseItems) {
  const wrap = document.getElementById("channelChips");
  if (!wrap) return;

  if (activeJstFilter !== "ALL" && !allowed.includes(activeJstFilter)) {
    activeJstFilter = "ALL";
  }

  const counts = {};
  for (const it of baseItems) {
    const id = mapSourceToJst(it);
    counts[id] = (counts[id] || 0) + 1;
  }

  const chips = [
    `<button type="button" class="chip ${activeJstFilter === "ALL" ? "active" : ""}" data-jst-filter="ALL">Wszystkie (${baseItems.length})</button>`,
    ...allowed.map((id) => {
      const label = getJstMeta(id).short || getJstMeta(id).name || id;
      const cnt = counts[id] || 0;
      return `<button type="button" class="chip ${activeJstFilter === id ? "active" : ""}" data-jst-filter="${escapeHtml(id)}">${escapeHtml(label)} (${cnt})</button>`;
    })
  ];

  wrap.innerHTML = chips.join("");
}

function renderEntries() {
  renderNextMeetingCard();

  const isTourist = state.activeView === "tourist";
  const heading = document.getElementById("entriesHeading");
  const scope = document.getElementById("entriesScope");
  const listEl = document.getElementById("entriesList");

  if (heading) heading.textContent = isTourist ? "Komunikaty dla turysty" : "Wpisy i komunikaty";
  const active = getEffectiveJst("entries");
  const regionText = state.tourist.outsideRegion
    ? "Poza Powiatem Kłodzkim"
    : getJstMeta(state.tourist.currentJst).name;

  if (scope) {
    scope.textContent = isTourist
      ? `Tryb: Turysta • Obszar: ${regionText} • Aktywne JST: ${formatJstList(active)}`
      : `Tryb: Mieszkaniec • Aktywne JST: ${formatJstList(active)}`;
  }

  const baseItems = getItemsForAllowedJst();
  renderJstChips(active, baseItems);
  if (!listEl) return;

  const items = getFilteredItems().slice(0, 60);
  if (!items.length) {
    listEl.innerHTML = `<div class="notice">Brak wpisów dla aktywnych JST/filtrów.</div>`;
    return;
  }

  listEl.innerHTML = items
    .map((it) => {
      const safeUrl = getItemUrl(it);
      const jstName = getJstMeta(mapSourceToJst(it)).name;
      const pubDate = getItemDate(it);
      return `
        <article class="item-card">
          <div class="item-meta">
            <span class="badge">${escapeHtml(jstName)}</span>
            ${pubDate ? `<span>${escapeHtml(pubDate)}</span>` : ""}
          </div>
          <h3 class="item-title">${escapeHtml(getItemTitle(it))}</h3>
          ${safeUrl ? `<a class="item-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">Otwórz źródło ↗</a>` : ""}
        </article>
      `;
    })
    .join("");
}

function renderEvents() {
  const el = document.getElementById("eventsList");
  if (!el) return;
  const events = getFilteredEvents().slice(0, 60);
  if (!events.length) {
    el.innerHTML = `<div class="notice">Brak wydarzeń/posiedzeń dla aktywnych JST.</div>`;
    return;
  }
  el.innerHTML = events
    .map((ev) => {
      const safeUrl = getItemUrl(ev);
      const jstName = getJstMeta(mapSourceToJst(ev)).name;
      const evDate = getItemDate(ev);
      return `
        <article class="item-card">
          <div class="item-meta">
            <span class="badge">${escapeHtml(jstName)}</span>
            ${evDate ? `<span>${escapeHtml(evDate)}</span>` : ""}
          </div>
          <h3 class="item-title">${escapeHtml(getItemTitle(ev))}</h3>
          ${safeUrl ? `<a class="item-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">Otwórz źródło ↗</a>` : ""}
        </article>
      `;
    })
    .join("");
}

function renderInfo() {
  const updEl = document.getElementById("infoLastUpdated");
  if (updEl) updEl.textContent = feedData.updatedAt || "brak danych";

  const listEl = document.getElementById("infoSourcesList");
  if (!listEl) return;

  if (!feedData.sources.length) {
    listEl.innerHTML = `<div class="notice">Brak skonfigurowanych źródeł w pliku danych.</div>`;
    return;
  }

  listEl.innerHTML = feedData.sources
    .map((s) => {
      const jstId = mapCodeToJst(s.code);
      const jstName = getJstMeta(jstId).name || jstId;
      const channel = mapChannel({ mode: s.mode, s: s.code });
      const safeUrl = sanitizeUrl(s.url);
      return `
        <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="badge">${escapeHtml(jstName)}</span>
            <span class="badge">${escapeHtml(channel)}</span>
          </div>
          ${safeUrl ? `<a class="item-link" style="white-space:nowrap;margin:0" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">Otwórz ↗</a>` : ""}
        </div>
      `;
    })
    .join("");
}

function renderConfig() {
  const wrap = document.getElementById("configModules");
  if (!wrap) return;

  const isResident = state.activeView === "resident";
  const profile = isResident ? state.resident : state.tourist;

  const defaultJstHtml = isResident
    ? `
      <div class="card" style="padding:12px;margin-bottom:12px">
        <strong>Domyślne JST mieszkańca</strong>
        <p class="section-sub" style="margin:4px 0 8px">Używane przez moduły z dziedziczeniem (nie zmieniają się przy przejściu w tryb Turysty).</p>
        <div>
          ${config.jst.map((j) => {
            const checked = profile.defaultJst.includes(j.id);
            return `<label style="margin-right:12px;display:inline-flex;align-items:center;gap:4px">
              <input type="checkbox" data-default-jst="${j.id}" ${checked ? "checked" : ""} /> ${escapeHtml(j.short || j.name)}
            </label>`;
          }).join("")}
        </div>
      </div>`
    : `
      <div class="notice" style="margin-bottom:12px">
        Aktywny obszar turysty: <strong>${escapeHtml(
          state.tourist.outsideRegion
            ? "Poza Powiatem Kłodzkim"
            : getJstMeta(state.tourist.currentJst).name
        )}</strong>.
      </div>`;

  const modulesHtml = Object.keys(MODULE_LABELS).map((key) => {
    const mod = profile.modules[key];
    const activeList = getEffectiveJst(key);
    const disabledChecks = !mod.enabled || (isResident && mod.inherit);

    const checks = config.jst.map((j) => {
      const checked = mod.inherit ? profile.defaultJst.includes(j.id) : mod.jst.includes(j.id);
      return `<label style="margin-right:12px;display:inline-flex;align-items:center;gap:4px;opacity:${disabledChecks ? 0.6 : 1}">
        <input type="checkbox" data-mod="${key}" data-jst="${j.id}" ${checked ? "checked" : ""} ${disabledChecks ? "disabled" : ""} /> ${escapeHtml(j.short || j.name)}
      </label>`;
    }).join("");

    return `
      <div class="card" style="padding:12px;margin-bottom:10px">
        <div class="toggle-row" style="border:none;padding:0 0 8px">
          <strong>${escapeHtml(MODULE_LABELS[key])}</strong>
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:13.5px">
            <input type="checkbox" data-mod-enabled="${key}" ${mod.enabled ? "checked" : ""} /> Włączony
          </label>
        </div>
        <div style="font-size:13px;color:var(--muted);margin-bottom:8px">
          Aktywne JST: ${escapeHtml(formatJstList(activeList))}
        </div>
        ${isResident ? `
          <label style="display:block;margin-bottom:8px;opacity:${mod.enabled ? 1 : 0.6}">
            <input type="checkbox" data-inherit="${key}" ${mod.inherit ? "checked" : ""} ${mod.enabled ? "" : "disabled"} />
            Dziedzicz domyślne JST (${escapeHtml(formatJstList(profile.defaultJst))})
          </label>` : ""}
        <div>${checks}</div>
      </div>`;
  }).join("");

  wrap.innerHTML = defaultJstHtml + modulesHtml;

  wrap.querySelectorAll("[data-default-jst]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const id = cb.dataset.defaultJst;
      const set = new Set(state.resident.defaultJst);
      cb.checked ? set.add(id) : set.delete(id);
      state.resident.defaultJst = Array.from(set);
      saveState(); render();
    });
  });

  wrap.querySelectorAll("[data-mod-enabled]").forEach((cb) => {
    cb.addEventListener("change", () => {
      profile.modules[cb.dataset.modEnabled].enabled = cb.checked;
      saveState(); render();
    });
  });

  wrap.querySelectorAll("[data-inherit]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const key = cb.dataset.inherit;
      profile.modules[key].inherit = cb.checked;
      if (!cb.checked && !profile.modules[key].jst.length) {
        profile.modules[key].jst = state.resident.defaultJst.slice();
      }
      saveState(); render();
    });
  });

  wrap.querySelectorAll("[data-mod]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const { mod, jst } = cb.dataset;
      const set = new Set(profile.modules[mod].jst);
      cb.checked ? set.add(jst) : set.delete(jst);
      profile.modules[mod].jst = Array.from(set);
      saveState(); render();
    });
  });
}

function render() {
  renderEntries();
  renderEvents();
  renderConfig();
  renderInfo();
}

function bindEvents() {
  document.getElementById("viewResident")?.addEventListener("click", () => setView("resident"));
  document.getElementById("viewTourist")?.addEventListener("click", () => setView("tourist"));
  document.getElementById("btnGpsDetect")?.addEventListener("click", detectGps);

  document.getElementById("btnInstallBanner")?.addEventListener("click", triggerInstall);
  document.getElementById("btnInstallInfo")?.addEventListener("click", triggerInstall);
  document.getElementById("btnDismissInstall")?.addEventListener("click", () => {
    document.getElementById("installBanner")?.classList.add("hidden");
  });
  document.getElementById("btnShareInfo")?.addEventListener("click", shareApp);
  document.getElementById("btnTestAlert")?.addEventListener("click", testLocalAlert);
  document.getElementById("btnForceUpdate")?.addEventListener("click", forceAppUpdate);
  document.getElementById("btnExportIcs")?.addEventListener("click", () => exportEventsIcs(getFilteredEvents()));

  document.getElementById("searchInput")?.addEventListener("input", (e) => {
    searchQuery = e.target.value || "";
    renderEntries();
  });

  document.getElementById("channelChips")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-jst-filter]");
    if (!chip) return;
    activeJstFilter = chip.dataset.jstFilter || "ALL";
    renderEntries();
  });

  document.getElementById("btnAcceptGps")?.addEventListener("click", () => {
    if (suggestedMatch) {
      if (suggestedMatch.outside) {
        state.tourist.outsideRegion = true;
        state.tourist.regionLabel = "Poza Powiatem Kłodzkim";
      } else {
        state.tourist.outsideRegion = false;
        state.tourist.currentJst = suggestedMatch.id;
        state.tourist.regionLabel = suggestedMatch.name;
      }
      saveState();
    }
    hideGpsBanner();
    setView("tourist");
  });

  document.getElementById("btnDismissGps")?.addEventListener("click", hideGpsBanner);
  document.querySelectorAll(".nav-inner button").forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));
  document.getElementById("btnInfo")?.addEventListener("click", () => switchTab(currentTab === "info" ? lastMainTab : "info"));
  document.getElementById("btnTheme")?.addEventListener("click", toggleTheme);

  document.getElementById("btnRefresh")?.addEventListener("click", async () => {
    setStatus("Odświeżam dane…");
    await Promise.allSettled([loadConfig(), loadBoundaries(true), loadFeed()]);
    setStatus(feedData.updatedAt ? `Aktualizacja: ${feedData.updatedAt}` : `Gotowe (${APP_VERSION})`);
    render();
  });
}

async function loadConfig() {
  try {
    const res = await fetch(`./data/config.json?v=${ASSET_VER}`, { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json.jst) && json.jst.length) {
        config = json;
        return;
      }
    }
  } catch {}
  config = { jst: FALLBACK_JST.slice() };
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`./sw.js?v=${ASSET_VER}`).catch(() => {});
  });
}

(async function init() {
  let savedTheme = "light";
  try { savedTheme = localStorage.getItem(THEME_KEY) || localStorage.getItem(LEGACY_THEME_KEY) || "light"; } catch {}
  applyTheme(savedTheme);
  syncViewButtons();
  bindEvents();
  registerServiceWorker();

  render();
  setStatus(`Gotowe (${APP_VERSION})`);

  await Promise.allSettled([loadConfig(), loadBoundaries(), loadFeed()]);
  if (feedData.updatedAt) setStatus(`Aktualizacja: ${feedData.updatedAt}`);
  render();
})();
