const APP_META = window.APP_META || {};
const APP_NAME = APP_META.name || "LocalWatch";
const APP_VERSION = APP_META.shortLabel || APP_META.fullVersion || "v1.2.0 Beta";
const APP_TITLE = APP_META.stage
  ? `${APP_NAME} (${APP_META.stage.toLowerCase()})`
  : APP_NAME;
const APP_SLUG = APP_NAME.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "localwatch";
const ASSET_VER = APP_META.cacheId || "1.2.0-beta";

const STORAGE_KEY = "localwatch_prefs_v1";
const LEGACY_STORAGE_KEY = "civigo_prefs_v1";
const THEME_KEY = "localwatch_theme_v1";
const LEGACY_THEME_KEY = "civigo_theme_v1";

const FALLBACK_JST = [
  { id: "MNR", name: "Miasto Nowa Ruda", short: "M. Nowa Ruda", kind: "miasto" },
  { id: "GNR", name: "Gmina Nowa Ruda", short: "Gm. Nowa Ruda", kind: "gmina" },
  { id: "RAD", name: "Radków", short: "Radków", kind: "gmina" },
  { id: "PKL", name: "Starostwo Powiatowe", short: "Starostwo Pow.", kind: "powiat" }
];

const DEFAULT_REGION = {
  id: "klodzki",
  name: "Powiat Kłodzki",
  countyCode: "PKL",
  dataBase: "./data",
  policeUrl: "https://klodzko.policja.gov.pl/",
  map: { center: [50.435, 16.652], zoom: 10 },
  defaults: { resident: ["MNR", "PKL"], tourist: ["MNR"] },
  defaultAirStation: "MKL",
  airStationMap: {
    MNR: "MNR", GNR: "MNR", RAD: "MNR",
    DUS: "DUS", SZC: "DUS", LEW: "DUS", LEN: "DUS", KUD: "DUS", POL: "DUS",
    MKL: "MKL", GKL: "MKL", BYS: "MKL", LAD: "MKL", STR: "MKL", MIE: "MKL", PKL: "MKL"
  },
  roadsGeo: {
    dkdw: "roads-dk-dw.geojson",
    mnr: "roads-mnr.geojson",
    gnr: "roads-gnr.geojson",
    boundaries: "boundaries-klodzko.geojson",
    solectwa: "solectwa-gnr.json"
  }
};

let regionsRegistry = { defaultRegion: DEFAULT_REGION.id, regions: [DEFAULT_REGION] };
let activeRegion = DEFAULT_REGION;

function regionDataPath(filename) {
  const base = String(activeRegion?.dataBase || "./data").replace(/\/+$/, "");
  return `${base}/${String(filename || "").replace(/^\/+/, "")}`;
}

function getCountyCode() {
  return activeRegion?.countyCode || "PKL";
}

function getRegionMapCenter() {
  const c = activeRegion?.map?.center;
  return Array.isArray(c) && c.length === 2 ? c : [50.435, 16.652];
}

function getRegionMapZoom() {
  const z = Number(activeRegion?.map?.zoom);
  return Number.isFinite(z) && z > 0 ? z : 10;
}

const TABS_BY_VIEW = {
  resident: [
    { id: "news", label: "Aktualności" },
    { id: "calendar", label: "Kalendarz" },
    { id: "roads", label: "Drogi" },
    { id: "help", label: "Pomoc" }
  ],
  tourist: [
    { id: "alerts", label: "Alerty" },
    { id: "places", label: "Miejsca" },
    { id: "roads", label: "Drogi" },
    { id: "help", label: "Pomoc" }
  ]
};

const TOURIST_KEYWORDS_REGEX =
  /(alarm|syren|przekroczeni|pm10|pm2[.,]5|smog|powietrz|ostrze[żz]en|zagro[żz]en|pow[oó]d[źz]|podtopien|wichur|wiatr|burz|utrudnien|zamkni[eę]t|wy[łl][aą]czon|objazd|remont\s+drog|parking|awari|przerw[ay]?\s+w\s+dostaw|k[aą]pielisk|basen|szlak|tras|turyst|festyn|koncert|imprez|wydarzen|muzeum|zabytek|kolej|poci[aą]g|autobus|komunikacj|feri|wakacj)/i;

const NEWS_CATEGORIES = [
  { id: "sesje", label: "Sesje i komisje", short: "Sesje" },
  { id: "akty", label: "Uchwały i zarządzenia", short: "Akty" },
  { id: "nieruchomosci", label: "Nieruchomości i przetargi", short: "Nieruchomości" },
  { id: "srodowisko", label: "Środowisko i inwestycje", short: "Środowisko" },
  { id: "urzad", label: "Urząd, praca i konkursy", short: "Urząd" }
];
const ALL_NEWS_CAT_IDS = NEWS_CATEGORIES.map((c) => c.id);
const NEWS_CAT_BY_ID = Object.fromEntries(NEWS_CATEGORIES.map((c) => [c.id, c]));

function getItemCategory(it) {
  const existing = String(it?.cat || "").toLowerCase();
  if (NEWS_CAT_BY_ID[existing]) return existing;
  const s = String(it?.s || "").toUpperCase();
  const t = getItemTitle(it);
  const sum = String(it?.summary || "");
  const u = getItemUrl(it);
  const text = `${t} ${sum}`;

  if (isScheduledMeetingTitle(t) || /^(SES|ES|KOM)-/.test(s) || /\b(sesj[ai]|posiedzeni[ae]\s+komisji|porz[aą]dek\s+obrad)\b/i.test(t)) {
    return "sesje";
  }
  if (/\b(nieruchomo[śs]c|dzia[łl]k|przetarg|dzier[żz]aw|zbyci|sprzeda[żz]|wynaj[ęe]c|lokal\w*\s+mieszkaln|warunk[oó]w\s+zabudowy|plan\w*\s+zagospodarowania|mpzp|rokowani|zam[oó]wie[ńn]\s+publicznych)/i.test(text)) {
    return "nieruchomosci";
  }
  if (/\b(rdo[śs]|woo[śs]|[śs]rodowisk|wodnoprawn|wody\s+polskie|odpad[oó]w|azbest|powietrz|pm10|przeciwpowodzi|pow[oó]d[źz]|budow[ay]|wiadukt|drog[ai]|fotowoltaicz|konsultacj[ei]\s+spo[łl]eczn|rewitalizacj|taryf[ay].*wod|p[oó]l\s+elektromagnetycznych|k[aą]pielisk)\b/i.test(text)) {
    return "srodowisko";
  }
  if (/\b(uchwa[łl][yaę]|zarz[aą]dzeni[ae]|opinia\s+rio|bud[żz]et|wieloletniej\s+prognozy\s+finansowej|postanowieni[ae]|statut)\b/i.test(text) || /\/(uchwala|zarzadzenie)\//i.test(u)) {
    return "akty";
  }
  return "urzad";
}

function getEnabledCategoriesForJst(jstId) {
  const map = state?.resident?.categoriesByJst;
  if (!map || !Array.isArray(map[jstId])) return ALL_NEWS_CAT_IDS.slice();
  return map[jstId].filter((id) => Boolean(NEWS_CAT_BY_ID[id]));
}

function isCategoryEnabledForJst(jstId, catId) {
  return getEnabledCategoriesForJst(jstId).includes(catId);
}


const DEFAULT_EMERGENCY_CONTACTS = [
  {
    name: "Numer alarmowy 112",
    desc: "Policja, Państwowa Straż Pożarna, Państwowe Ratownictwo Medyczne (całodobowo).",
    phone: "112",
    urgent: true
  },
  {
    name: "GOPR — Ratownictwo Górskie",
    desc: "Numer ratunkowy w górach (Grupa Sudecka GOPR / aplikacja Ratunek).",
    phone: "985",
    urgent: true
  },
  {
    name: "GOPR — numer bezpośredni",
    desc: "Alternatywny całodobowy numer ratunkowy w górach.",
    phone: "601 100 300",
    urgent: true
  }
];

function createDefaultState() {
  const resDef = activeRegion?.defaults?.resident || ["MNR", "PKL"];
  const turDef = activeRegion?.defaults?.tourist || ["MNR"];
  return {
    regionId: activeRegion?.id || DEFAULT_REGION.id,
    activeView: "resident",
    resident: { jst: resDef.slice(), categoriesByJst: {} },
    tourist: { jst: turDef.slice() }
  };
}

function uniqueIds(list) {
  return Array.from(new Set((Array.isArray(list) ? list : []).filter((x) => typeof x === "string" && x)));
}

function mergeState(raw) {
  const base = createDefaultState();
  if (!raw || typeof raw !== "object") return base;

  const activeView = raw.activeView === "tourist" ? "tourist" : "resident";
  const resRaw = raw.resident || {};
  const turRaw = raw.tourist || {};

  // Migracja z poprzedniego schematu (defaultJst / currentJst)
  const resJst = Array.isArray(resRaw.jst)
    ? uniqueIds(resRaw.jst)
    : Array.isArray(resRaw.defaultJst)
      ? uniqueIds(resRaw.defaultJst)
      : base.resident.jst.slice();

  let turJst = base.tourist.jst.slice();
  if (Array.isArray(turRaw.jst)) {
    turJst = uniqueIds(turRaw.jst);
  } else if (typeof turRaw.currentJst === "string" && turRaw.currentJst) {
    turJst = [turRaw.currentJst];
  }

  const rawCatMap = resRaw.categoriesByJst && typeof resRaw.categoriesByJst === "object"
    ? resRaw.categoriesByJst
    : {};
  const categoriesByJst = {};
  for (const [k, v] of Object.entries(rawCatMap)) {
    if (typeof k === "string" && Array.isArray(v)) {
      categoriesByJst[k] = uniqueIds(v).filter((id) => Boolean(NEWS_CAT_BY_ID[id]));
    }
  }

  const regionId = typeof raw.regionId === "string" && raw.regionId ? raw.regionId : base.regionId;

  return {
    regionId,
    activeView,
    resident: { jst: resJst, categoriesByJst },
    tourist: { jst: turJst }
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
  schedulePushSync();
}

let config = { jst: FALLBACK_JST.slice() };
let state = loadState();
let lastMainTab = state.activeView === "tourist" ? "alerts" : "news";
let currentTab = lastMainTab;

let feedData = { items: [], events: [], sources: [], updatedAt: null };
let alertsBundle = {
  updatedAt: null,
  conditions: { air: [], hydro: [] },
  alerts: [],
  quickLinks: []
};
let servicesData = null;
let placesData = [];
let roadsData = null;
let roadsDkDwGeo = null;
let roadsMnrGeo = null;
let roadsGnrGeo = null;
let boundariesGeo = null;
let solectwaGnrData = null;
let roadsGeoLoaded = false;

let roadsMap = null;
let roadsLayers = { dkdw: null, mnr: null, gnr: null, boundaries: null, parkings: null };
let placesMap = null;
let placesMarkersLayer = null;
let userLocationLayer = null;
let userLocationActive = false;
let userCoords = null; // { lat, lng, accuracy }
let gpsWatchId = null;
let gpsHasCenteredOnce = false;
let activeRoadLayers = { dkdw: true, mnr: true, gnr: true, boundaries: true, parkings: true };
let culturalEventsData = [];
let changelogData = null;

let activeNewsJstFilter = "ALL";
let activeNewsCatFilter = "ALL";
let activeCalendarFilter = "ALL";
let activePlaceCategory = "ALL";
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

function sanitizeTel(phone) {
  return String(phone || "").replace(/[^+\d]/g, "");
}

function formatPlDateTime(raw) {
  if (!raw) return "";
  const s = String(raw).trim();
  const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(s) ? s.replace(" ", "T") : s;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return s;
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}.${mm}, ${hh}:${min}`;
}

function getJstMeta(id) {
  return config.jst.find((j) => j.id === id) || { id, name: id, short: id };
}

function getActiveJst() {
  const validIds = new Set(config.jst.map((j) => j.id));
  const raw = state.activeView === "tourist" ? state.tourist.jst : state.resident.jst;
  return raw.filter((id) => validIds.has(id));
}

function formatJstList(ids) {
  if (!ids || !ids.length) return "nie wybrano";
  return ids.map((id) => getJstMeta(id).short || id).join(", ");
}

function matchesSelectedJst(recordJst, allowed) {
  if (!allowed.length) return false;
  if (!recordJst) return true;
  if (Array.isArray(recordJst)) {
    if (!recordJst.length) return false;
    return recordJst.some((id) => {
      const up = String(id || "").toUpperCase();
      return up === "ALL" || up === "POWIAT" || allowed.includes(mapCodeToJst(up));
    });
  }
  const up = String(recordJst).toUpperCase();
  if (up === "ALL" || up === "POWIAT") return true;
  return allowed.includes(mapCodeToJst(up));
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

// --- Udostępnianie, powiadomienia, aktualizacja ---
async function shareApp() {
  const url = new URL("./", window.location.href).href;
  if (navigator.share) {
    try { await navigator.share({ title: APP_TITLE, url }); return; } catch {}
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
    reg.showNotification(APP_TITLE, {
      body: "Test powiadomienia lokalnego działa.",
      icon: `./icon-192.png?v=${ASSET_VER}`
    });
  } else {
    new Notification(APP_TITLE, { body: "Test powiadomienia lokalnego działa." });
  }
}

let isUpdatingApp = false;

async function forceAppUpdate() {
  if (isUpdatingApp) return;
  isUpdatingApp = true;

  const refreshBtn = document.getElementById("btnRefresh");
  if (refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.style.opacity = "0.65";
    const svg = refreshBtn.querySelector("svg");
    if (svg) {
      svg.style.transition = "transform 0.7s linear";
      svg.style.transform = "rotate(360deg)";
    }
  }
  setStatus("Aktualizuję aplikację…");

  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => {})));
    }
  } catch {}
  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set("_u", String(Date.now()));
  window.location.replace(nextUrl.toString());
}

// --- Mapowanie i parsowanie danych ---
function mapCodeToJst(code) {
  const s = String(code || "").toUpperCase();
  const exact = config.jst.find((j) => j.id === s || s.endsWith(`-${j.id}`));
  if (exact) return exact.id;
  const county = getCountyCode();
  if (s.includes(county) || s.includes("POW")) return county;
  return s || config.jst[0]?.id || "MNR";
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

function getItemDocsUrl(it) {
  return sanitizeUrl(it?.docsUrl || "");
}

function renderItemLinksHtml(it, fallbackLabel = "Otwórz źródło", inline = false) {
  const safeUrl = getItemUrl(it);
  const safeDocs = getItemDocsUrl(it);
  if (!safeUrl && !safeDocs) return "";

  const isPdf = /\.pdf(\?|$)/i.test(safeUrl);
  const isMeeting = isScheduledMeetingTitle(getItemTitle(it));
  let primaryLabel = fallbackLabel;
  if (safeDocs) {
    primaryLabel = isPdf ? "Zawiadomienie (PDF)" : (isMeeting ? "Zawiadomienie" : fallbackLabel);
  } else if (isPdf && isMeeting) {
    primaryLabel = "Zawiadomienie (PDF)";
  }

  const docsLabel = String(it?.docsLabel || "Druki na sesję").trim();
  const links = [];
  if (safeUrl) {
    links.push(`<a class="item-link" style="margin:0" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">${escapeHtml(primaryLabel)} ↗</a>`);
  }
  if (safeDocs && safeDocs !== safeUrl) {
    links.push(`<a class="item-link" style="margin:0" href="${escapeHtml(safeDocs)}" target="_blank" rel="noopener">${escapeHtml(docsLabel)} ↗</a>`);
  }

  const marginStyle = inline ? "" : "margin-top:8px;";
  return `<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;${marginStyle}">${links.join("")}</div>`;
}

function isScheduledMeetingTitle(title) {
  const s = String(title || "").trim();
  if (!s) return false;
  if (/^(uchwa[łl][yaę]|protok[oó][łl]|wykaz(\s+(uchwa[łl]|g[łl]osowa[ńn]))?|wyniki\s+g[łl]osowa[ńn]|transmisj|nagranie|rejestr)/i.test(s)) {
    return false;
  }
  if (/\b(wykaz|lista|zestawienie|komplet)\b.*\bw\s+dniu\b.*\broku\b/i.test(s)) {
    return false;
  }
  return /(zawiadomieni[ea]\s+o\s+(sesj|posiedzeni|komisj|[IVXLCDM]+\s+sesj)|zwo[łl]ani[eu]\s+(?:(?:nadzwyczajnej|zwyczajnej|uroczystej|[IVXLCDM]+)\s+)?sesj|porz[aą]dek\s+obrad|termin(?:y|[oó]w)?\s+(sesj|posiedze[ńn]|posiedzeni|komisj)|(?:wsp[oó]lne\s+)?posiedzeni[ae]\s*(?::\s*)?(?:wyjazdowe\s+)?komisj|informacj[aą]\s+o\s+posiedzeni|s\s*e\s*s\s*j\s*a\s+(rady|nadzwyczajna|zwyczajna|absolutoryjna|bud[żz]etowa)|\b[IVXLCDM]+\s+(?:nadzwyczajna\s+)?sesj[ai]\b)/i.test(s);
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

function normalizeAlertsPayload(json) {
  if (!json) {
    return { updatedAt: null, conditions: { air: [], hydro: [] }, alerts: [], quickLinks: [] };
  }
  if (Array.isArray(json)) {
    return { updatedAt: null, conditions: { air: [], hydro: [] }, alerts: json, quickLinks: [] };
  }
  const rawAir = json.conditions?.air;
  const air = Array.isArray(rawAir)
    ? rawAir.filter(Boolean)
    : rawAir && typeof rawAir === "object"
      ? [rawAir]
      : [];
  const hydro = Array.isArray(json.conditions?.hydro) ? json.conditions.hydro.filter(Boolean) : [];
  const alerts = Array.isArray(json.alerts) ? json.alerts.filter(Boolean) : [];
  const quickLinks = Array.isArray(json.quickLinks) ? json.quickLinks.filter(Boolean) : [];
  return {
    updatedAt: json.updatedAt || null,
    conditions: { air, hydro },
    alerts,
    quickLinks
  };
}

async function fetchJsonOptional(relPath) {
  try {
    const res = await fetch(`${relPath}?v=${ASSET_VER}`, { cache: "no-store" });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function applyActiveRegion(regionObj) {
  activeRegion = { ...DEFAULT_REGION, ...(regionObj || {}) };
  if (Array.isArray(activeRegion.jst) && activeRegion.jst.length) {
    config = {
      jst: activeRegion.jst.map((j) => ({
        id: j.code || j.id,
        name: j.name || j.code || j.id,
        short: j.shortName || j.short || j.name || j.code || j.id,
        kind: j.type || j.kind || "gmina"
      }))
    };
  }
}

async function loadConfig() {
  const regJson = await fetchJsonOptional("./data/regions.json");
  if (regJson && Array.isArray(regJson.regions) && regJson.regions.length) {
    regionsRegistry = regJson;
    const enabled = regJson.regions.filter((r) => r && r.enabled !== false);
    const chosen =
      enabled.find((r) => r.id === state.regionId) ||
      enabled.find((r) => r.id === regJson.defaultRegion) ||
      enabled[0] ||
      DEFAULT_REGION;
    applyActiveRegion(chosen);
    state.regionId = activeRegion.id;
    return;
  }

  const json = await fetchJsonOptional("./data/config.json");
  if (json && Array.isArray(json.jst) && json.jst.length) {
    config = {
      ...json,
      jst: json.jst.map((j) =>
        j.id === getCountyCode()
          ? { ...j, name: "Starostwo Powiatowe", short: "Starostwo Pow." }
          : j
      )
    };
    return;
  }
  config = { jst: FALLBACK_JST.slice() };
}

async function switchRegion(nextRegionId) {
  const target = (regionsRegistry.regions || []).find((r) => r.id === nextRegionId && r.enabled !== false);
  if (!target || target.id === activeRegion.id) return;
  applyActiveRegion(target);
  state.regionId = activeRegion.id;
  state.resident.jst = (activeRegion.defaults?.resident || config.jst.slice(0, 2).map((j) => j.id)).slice();
  state.resident.categoriesByJst = {};
  state.tourist.jst = (activeRegion.defaults?.tourist || config.jst.map((j) => j.id)).slice();
  saveState();

  activeNewsJstFilter = "ALL";
  activeNewsCatFilter = "ALL";
  roadsGeoLoaded = false;
  roadsDkDwGeo = roadsMnrGeo = roadsGnrGeo = boundariesGeo = solectwaGnrData = null;

  await Promise.allSettled([loadFeed(), loadOptionalDatasets()]);
  if (roadsMap) roadsMap.setView(getRegionMapCenter(), getRegionMapZoom());
  if (placesMap) placesMap.setView(getRegionMapCenter(), getRegionMapZoom());
  render();
}

async function loadFeed() {
  const json = await fetchJsonOptional(regionDataPath("feed-full.json"));
  if (!json) return;
  feedData = normalizeFeedCollection(json);
  if (feedData.updatedAt) {
    setStatus(`Aktualizacja: ${feedData.updatedAt}`);
  }
}

async function loadOptionalDatasets() {
  const [alertsJson, servicesJson, placesJson, eventsJson, roadsJson, changelogJson] = await Promise.all([
    fetchJsonOptional(regionDataPath("alerts.json")),
    fetchJsonOptional(regionDataPath("services.json")),
    fetchJsonOptional(regionDataPath("places.json")),
    fetchJsonOptional(regionDataPath("events.json")),
    fetchJsonOptional(regionDataPath("roads.json")),
    fetchJsonOptional("./data/changelog.json")
  ]);

  alertsBundle = normalizeAlertsPayload(alertsJson);
  servicesData = servicesJson && typeof servicesJson === "object" ? servicesJson : null;
  roadsData = roadsJson && typeof roadsJson === "object" ? roadsJson : null;
  changelogData = changelogJson && typeof changelogJson === "object" ? changelogJson : null;

  placesData = Array.isArray(placesJson?.places)
    ? placesJson.places
    : Array.isArray(placesJson) ? placesJson : [];

  culturalEventsData = Array.isArray(eventsJson?.events)
    ? eventsJson.events
    : Array.isArray(eventsJson) ? eventsJson : [];
}

// --- Filtry i selektory (Alerty i GIOŚ) ---
function getActiveAlerts(categoryFilter = null) {
  const allowed = getActiveJst();
  const list = alertsBundle.alerts || [];
  if (!allowed.length || !list.length) return [];

  const nowMs = Date.now();
  const severityOrder = {
    danger: 0,
    high: 0,
    critical: 0,
    warn: 1,
    warning: 1,
    med: 1,
    medium: 1,
    info: 2,
    low: 2
  };

  return list
    .filter((a) => {
      if (Array.isArray(a.audience) && a.audience.length && !a.audience.includes(state.activeView)) {
        return false;
      }
      const recordScope = a.scope ?? a.jst ?? a.jsts ?? a.area;
      if (!matchesSelectedJst(recordScope, allowed)) return false;

      if (categoryFilter) {
        const cat = String(a.category || "").toLowerCase();
        if (categoryFilter === "road") {
          if (cat !== "road" && cat !== "roads") return false;
        } else if (cat !== categoryFilter) {
          return false;
        }
      }

      const exp = a.expiresAt || a.validUntil || a.until;
      if (exp) {
        const expMs = Date.parse(exp);
        if (!Number.isNaN(expMs) && expMs <= nowMs) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const sa = severityOrder[String(a.level || a.severity || "info").toLowerCase()] ?? 9;
      const sb = severityOrder[String(b.level || b.severity || "info").toLowerCase()] ?? 9;
      return sa - sb;
    });
}

function getAirIndexColor(indexName) {
  const s = String(indexName || "").toLowerCase();
  if (s.includes("bardzo dobry")) return "#15803d";
  if (s.includes("dobry")) return "#16a34a";
  if (s.includes("umiarkowany")) return "#b45309";
  if (s.includes("dostateczny")) return "#c2410c";
  if (s.includes("zły")) return "#b91c1c";
  return "#475569";
}

function getAirForSelectedJst(allowed) {
  const stations = alertsBundle.conditions?.air || [];
  if (!stations.length || !allowed.length) return [];

  const countyCode = getCountyCode();
  const airMap = activeRegion?.airStationMap || {};
  const defaultAir = activeRegion?.defaultAirStation || "";
  const municipal = allowed.filter((id) => id !== countyCode);
  if (!municipal.length) {
    // Wybrano wyłącznie powiat — pokaż wszystkie stacje powiatu
    return stations.map((st) => ({ station: st, isNearest: false }));
  }

  const byKey = new Map();

  for (const jstId of municipal) {
    let direct = stations.find((st) => Array.isArray(st.scope) && st.scope.includes(jstId));
    if (direct) {
      const key = String(direct.id ?? direct.station);
      byKey.set(key, { station: direct, isNearest: false });
      continue;
    }

    const nearestCode = airMap[jstId] || defaultAir;
    const nearest =
      stations.find((st) => Array.isArray(st.scope) && st.scope.includes(nearestCode)) ||
      stations[0];

    if (nearest) {
      const key = String(nearest.id ?? nearest.station);
      if (!byKey.has(key)) {
        byKey.set(key, { station: nearest, isNearest: true });
      }
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (a.isNearest !== b.isNearest) return a.isNearest ? 1 : -1;
    return (b.station.pm10 ?? -1) - (a.station.pm10 ?? -1);
  });
}

function renderAirRowHtml(entry, highlightTag = "") {
  const st = entry.station;
  const idxLabel = st.index || "Brak indeksu";
  const idxColor = getAirIndexColor(idxLabel);
  const pmParts = [];
  if (st.pm10 !== null && st.pm10 !== undefined) pmParts.push(`PM10: <strong>${escapeHtml(st.pm10)}</strong>`);
  if (st.pm25 !== null && st.pm25 !== undefined) pmParts.push(`PM2.5: <strong>${escapeHtml(st.pm25)}</strong>`);
  const metrics = pmParts.length ? `${pmParts.join(" • ")} µg/m³` : "Brak bieżącego odczytu pyłów";
  const tag = highlightTag || (entry.isNearest ? "najbliższa stacja" : "");

  return `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:nowrap;padding:6px 0;border-top:1px solid var(--border)">
      <div style="flex:1;min-width:0">
        <div style="font-size:13.5px;font-weight:600;line-height:1.3">
          ${escapeHtml(st.station || st.city || "Stacja GIOŚ")}
          ${tag ? `<span style="font-size:11.5px;font-weight:500;color:var(--muted)"> (${escapeHtml(tag)})</span>` : ""}
        </div>
        <div style="font-size:12.5px;color:var(--muted)">${metrics}</div>
      </div>
      <span style="flex-shrink:0;display:inline-block;background:${idxColor};color:#fff;font-size:11.5px;font-weight:700;padding:3px 8px;border-radius:999px;white-space:nowrap">
        ${escapeHtml(idxLabel)}
      </span>
    </div>
  `;
}

// --- Filtry i selektory (BIP i Kalendarz) ---
function getResidentBaseItems() {
  const allowed = getActiveJst();
  if (!allowed.length) return [];
  const q = searchQuery.trim().toLowerCase();
  return feedData.items.filter((item) => {
    const jstId = mapSourceToJst(item);
    if (!allowed.includes(jstId)) return false;
    const catId = getItemCategory(item);
    if (!isCategoryEnabledForJst(jstId, catId)) return false;
    const jstName = getJstMeta(jstId).name || "";
    const catLabel = NEWS_CAT_BY_ID[catId]?.label || "";
    const text = `${getItemTitle(item)} ${item.summary || ""} ${jstName} ${catLabel}`.toLowerCase();
    return !q || text.includes(q);
  });
}

function getResidentFilteredByJst() {
  const allowed = getActiveJst();
  if (!allowed.length) return [];
  if (activeNewsJstFilter !== "ALL" && !allowed.includes(activeNewsJstFilter)) {
    activeNewsJstFilter = "ALL";
  }
  const base = getResidentBaseItems();
  if (activeNewsJstFilter === "ALL") return base;
  return base.filter((item) => mapSourceToJst(item) === activeNewsJstFilter);
}

function getResidentFilteredItems() {
  const byJst = getResidentFilteredByJst();
  if (activeNewsCatFilter === "ALL") return byJst;
  return byJst.filter((item) => getItemCategory(item) === activeNewsCatFilter);
}

function getTouristKeywordNotices() {
  const allowed = getActiveJst();
  if (!allowed.length) return [];
  return feedData.items
    .filter((item) => {
      const jstId = mapSourceToJst(item);
      if (!allowed.includes(jstId)) return false;
      const haystack = `${getItemTitle(item)} ${item.summary || ""}`;
      return TOURIST_KEYWORDS_REGEX.test(haystack);
    })
    .slice(0, 25);
}

function getOfficialEvents() {
  const allowed = getActiveJst();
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

    const titleKey = String(title || "").replace(/\s*\.\.\.\s*$/, "").trim().toLowerCase();
    const dateKey = parsed.date.toISOString().slice(0, 10);
    const key = `${jst}|${titleKey}|${dateKey}`;
    if (seen.has(key)) continue;
    seen.add(key);

    deduped.push({ ev: { ...ev, _kind: "OFFICIAL" }, parsed });
  }

  deduped.sort((a, b) => {
    const ta = a.parsed.date.getTime();
    const tb = b.parsed.date.getTime();
    if (ta !== tb) return ta - tb;
    return String(getItemTitle(a.ev)).localeCompare(String(getItemTitle(b.ev)), "pl");
  });

  return deduped;
}

function getCulturalEvents() {
  const allowed = getActiveJst();
  if (!allowed.length || !culturalEventsData.length) return [];

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
  const list = [];

  for (const ev of culturalEventsData) {
    if (!matchesSelectedJst(ev.jst || ev.s, allowed)) continue;
    const parsed = parseEventDateObj(ev);
    if (parsed && parsed.date.getTime() < startOfToday) continue;
    list.push({ ev: { ...ev, _kind: "CULTURE" }, parsed });
  }

  list.sort((a, b) => {
    const ta = a.parsed ? a.parsed.date.getTime() : Number.MAX_SAFE_INTEGER;
    const tb = b.parsed ? b.parsed.date.getTime() : Number.MAX_SAFE_INTEGER;
    return ta - tb;
  });

  return list;
}

function getCombinedCalendarEvents() {
  const official = activeCalendarFilter === "CULTURE" ? [] : getOfficialEvents();
  const cultural = activeCalendarFilter === "OFFICIAL" ? [] : getCulturalEvents();
  const all = [...official, ...cultural];
  all.sort((a, b) => {
    const ta = a.parsed ? a.parsed.date.getTime() : Number.MAX_SAFE_INTEGER;
    const tb = b.parsed ? b.parsed.date.getTime() : Number.MAX_SAFE_INTEGER;
    return ta - tb;
  });
  return all.map((x) => x.ev);
}

function getNextUpcomingMeeting() {
  const list = getOfficialEvents();
  if (!list.length) return null;

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();

  for (const item of list) {
    if (item.parsed.hasTime) {
      if (item.parsed.date.getTime() >= now.getTime() - 2 * 60 * 60 * 1000) {
        return { ev: item.ev, date: item.parsed.date };
      }
    } else if (item.parsed.date.getTime() > startOfToday) {
      return { ev: item.ev, date: item.parsed.date };
    }
  }
  return null;
}

const icsEventMap = new Map();

function escapeIcsText(str) {
  return String(str || "")
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function formatIcsLocalDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}

function formatIcsLocalDateTime(d) {
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${formatIcsLocalDate(d)}T${hh}${mm}00`;
}

function formatIcsUtcStamp(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  return `${y}${m}${day}T${hh}${mm}${ss}Z`;
}

function exportEventsIcs(events, filename = `${APP_SLUG}-kalendarz.ics`) {
  if (!events || !events.length) return alert("Brak pozycji do eksportu.");
  const stamp = formatIcsUtcStamp(new Date());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//${APP_NAME}//PL`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH"
  ];

  events.slice(0, 30).forEach((ev, i) => {
    const parsed = parseEventDateObj(ev);
    const title = escapeIcsText(getItemTitle(ev));
    const url = getItemUrl(ev);
    const jstName = getJstMeta(mapSourceToJst(ev)).name;
    const uidBase = String(ev.id || `${toIcsDate(ev)}-${i}`).replace(/[^a-zA-Z0-9_-]/g, "");

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${APP_SLUG}-${uidBase}@localwatch`);
    lines.push(`DTSTAMP:${stamp}`);

    if (parsed && parsed.hasTime) {
      const start = parsed.date;
      const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
      lines.push(`DTSTART:${formatIcsLocalDateTime(start)}`);
      lines.push(`DTEND:${formatIcsLocalDateTime(end)}`);
    } else if (parsed) {
      const start = parsed.date;
      const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${formatIcsLocalDate(start)}`);
      lines.push(`DTEND;VALUE=DATE:${formatIcsLocalDate(end)}`);
    } else {
      const dt = toIcsDate(ev);
      lines.push(`DTSTART;VALUE=DATE:${dt}`);
      lines.push(`DTEND;VALUE=DATE:${dt}`);
    }

    lines.push(`SUMMARY:${title}`);
    if (ev.place) {
      lines.push(`LOCATION:${escapeIcsText(ev.place)}`);
    }
    const docsUrl = getItemDocsUrl(ev);
    const descParts = [jstName, url, docsUrl ? `Druki: ${docsUrl}` : ""].filter(Boolean);
    if (descParts.length) {
      lines.push(`DESCRIPTION:${escapeIcsText(descParts.join(" — "))}`);
    }
    if (url) {
      lines.push(`URL:${url}`);
    }
    lines.push("END:VEVENT");
  });

  lines.push("END:VCALENDAR");
  const blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}

function exportSingleEventIcs(ev) {
  if (!ev) return;
  const dt = toIcsDate(ev);
  exportEventsIcs([ev], `${APP_SLUG}-wydarzenie-${dt}.ics`);
}

function isAppleDevice() {
  const ua = navigator.userAgent || "";
  const platform = navigator.userAgentData?.platform || navigator.platform || "";
  return /iPad|iPhone|iPod|Macintosh|Mac OS X/i.test(ua) || /^Mac/i.test(platform);
}

function getAddToCalendarLabel() {
  return isAppleDevice() ? "Dodaj do Kalendarza Apple" : "Dodaj do Kalendarza Google";
}

function buildGoogleCalendarUrl(ev) {
  const parsed = parseEventDateObj(ev);
  const title = getItemTitle(ev);
  const url = getItemUrl(ev);
  const docsUrl = getItemDocsUrl(ev);
  const jstName = getJstMeta(mapSourceToJst(ev)).name;

  let dates = "";
  let isTimed = false;
  if (parsed && parsed.hasTime) {
    const start = parsed.date;
    const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
    dates = `${formatIcsLocalDateTime(start)}/${formatIcsLocalDateTime(end)}`;
    isTimed = true;
  } else if (parsed) {
    const start = parsed.date;
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
    dates = `${formatIcsLocalDate(start)}/${formatIcsLocalDate(end)}`;
  } else {
    const dt = toIcsDate(ev);
    dates = `${dt}/${dt}`;
  }

  const descParts = [
    jstName,
    url ? `Źródło: ${url}` : "",
    docsUrl ? `Druki na sesję: ${docsUrl}` : ""
  ].filter(Boolean);

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    dates
  });
  if (isTimed) params.set("ctz", "Europe/Warsaw");
  if (descParts.length) params.set("details", descParts.join("\n"));
  if (ev.place) params.set("location", ev.place);

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function addEventToCalendar(ev) {
  if (!ev) return;
  if (isAppleDevice()) {
    exportSingleEventIcs(ev);
    return;
  }
  const gcalUrl = buildGoogleCalendarUrl(ev);
  window.open(gcalUrl, "_blank", "noopener");
}

// --- Nawigacja ---
function setStatus(text) {
  const el = document.getElementById("lastUpdated");
  if (el) el.textContent = text;
}

function getAllowedTabsForView(view) {
  return (TABS_BY_VIEW[view] || TABS_BY_VIEW.resident).map((t) => t.id);
}

function renderBottomNav() {
  const nav = document.getElementById("bottomNav");
  if (!nav) return;
  const tabs = TABS_BY_VIEW[state.activeView] || TABS_BY_VIEW.resident;
  nav.innerHTML = tabs
    .map(
      (t) =>
        `<button type="button" class="${currentTab === t.id ? "active" : ""}" data-tab="${escapeHtml(t.id)}"><span>${escapeHtml(t.label)}</span></button>`
    )
    .join("");
}

function syncHeaderButtons() {
  const btnConfig = document.getElementById("btnConfig");
  const btnInfo = document.getElementById("btnInfo");
  btnConfig?.classList.toggle("active", currentTab === "config");
  btnConfig?.setAttribute("aria-pressed", String(currentTab === "config"));
  btnInfo?.classList.toggle("active", currentTab === "info");
  btnInfo?.setAttribute("aria-pressed", String(currentTab === "info"));
}

function syncViewButtons() {
  const isRes = state.activeView === "resident";
  const btnRes = document.getElementById("viewResident");
  const btnTur = document.getElementById("viewTourist");
  btnRes?.classList.toggle("active", isRes);
  btnRes?.setAttribute("aria-pressed", String(isRes));
  btnTur?.classList.toggle("active", !isRes);
  btnTur?.setAttribute("aria-pressed", String(!isRes));
  const quickLabel = document.getElementById("quickJstLabel");
  if (quickLabel) {
    quickLabel.textContent = `Gminy: ${formatJstList(getActiveJst())}`;
  }
}

function scrollViewToTop() {
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  const main = document.querySelector("main");
  if (main) main.scrollTop = 0;
}

function switchTab(tab) {
  const mainTabs = getAllowedTabsForView(state.activeView);
  if (mainTabs.includes(tab)) {
    lastMainTab = tab;
  }
  currentTab = tab;

  renderBottomNav();
  syncHeaderButtons();

  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tab}`);
  });

  scrollViewToTop();

  if (tab === "roads") {
    ensureRoadsGeoLoaded().then(() => {
      renderRoadsMap();
      setTimeout(() => roadsMap?.invalidateSize(), 80);
    });
  }
  if (tab === "places") {
    renderPlacesMap(getFilteredPlaces());
    setTimeout(() => placesMap?.invalidateSize(), 80);
  }
}

function setView(view) {
  const nextView = view === "tourist" ? "tourist" : "resident";
  if (state.activeView === nextView) return;
  state.activeView = nextView;
  saveState();

  const allowedTabs = getAllowedTabsForView(nextView);
  if (currentTab !== "config" && currentTab !== "info" && !allowedTabs.includes(currentTab)) {
    currentTab = allowedTabs[0];
    lastMainTab = currentTab;
  } else if (!allowedTabs.includes(lastMainTab)) {
    lastMainTab = allowedTabs[0];
  }

  syncViewButtons();
  switchTab(currentTab);
  render();
}

// --- Renderowanie zakładek ---
function renderNoJstNotice() {
  return `
    <div class="notice">
      Nie wybrano żadnej gminy dla trybu <strong>${state.activeView === "tourist" ? "Dla Turysty" : "Dla Mieszkańca"}</strong>.
      <div class="btn-row">
        <button type="button" class="btn sm" data-open-config="1">Wybierz gminy (⚙️)</button>
      </div>
    </div>
  `;
}

function renderAlertCard(a) {
  const lvl = String(a.level || a.severity || "info").toLowerCase();
  const lvlClass = lvl === "danger" || lvl === "high" || lvl === "critical"
    ? ""
    : lvl === "warn" || lvl === "warning" || lvl === "med" || lvl === "medium"
      ? "level-med"
      : "level-info";
  const safeUrl = sanitizeUrl(a.url || a.u || "");
  const sourceLabel = a.source || a.issuer || "Alert";

  const rawScope = a.scope ?? a.jst ?? a.jsts ?? a.area;
  let scopeLabel = "";
  if (Array.isArray(rawScope)) {
    const clean = rawScope.filter((x) => x && String(x).toUpperCase() !== "ALL");
    scopeLabel = clean.length ? formatJstList(clean.map(mapCodeToJst)) : (activeRegion.name || "Powiat");
  } else if (rawScope && String(rawScope).toUpperCase() !== "ALL") {
    scopeLabel = getJstMeta(mapCodeToJst(rawScope)).short;
  }

  const expRaw = a.expiresAt || a.validUntil || a.until || "";
  const validLabel = a.validLabel || (expRaw ? formatPlDateTime(expRaw) : "");

  return `
    <article class="alert-card ${lvlClass}">
      <div class="item-meta">
        <span class="badge">${escapeHtml(sourceLabel)}</span>
        ${scopeLabel ? `<span>${escapeHtml(scopeLabel)}</span>` : ""}
        ${validLabel ? `<span>Ważny do: ${escapeHtml(validLabel)}</span>` : ""}
      </div>
      <h4 class="item-title">${escapeHtml(a.title || a.t || "Komunikat")}</h4>
      ${a.body || a.summary ? `<p class="item-summary">${escapeHtml(a.body || a.summary)}</p>` : ""}
      ${safeUrl ? `<a class="item-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">Szczegóły ↗</a>` : ""}
    </article>
  `;
}

function renderResidentAlertStrip() {
  const strip = document.getElementById("residentAlertStrip");
  if (!strip) return;

  const allowed = getActiveJst();
  const active = getActiveAlerts();
  const airMatches = getAirForSelectedJst(allowed);

  if (!allowed.length || (!active.length && !airMatches.length)) {
    strip.innerHTML = "";
    strip.classList.add("hidden");
    return;
  }

  const blocks = [];

  if (active.length) {
    const shown = active.slice(0, 3);
    blocks.push(`
      <div class="alert-strip" style="margin-bottom:${airMatches.length ? "10px" : "0"}">
        <div class="alert-strip-head">Aktywne alerty (${active.length})</div>
        ${shown
          .map((a) => {
            const safeUrl = sanitizeUrl(a.url || a.u || "");
            const validUntil = a.expiresAt ? formatPlDateTime(a.expiresAt) : "";
            return `
              <div style="font-size:13.5px;margin-top:5px;line-height:1.4">
                <strong>${escapeHtml(a.source || "Alert")}:</strong> ${escapeHtml(a.title || a.t || "")}
                ${validUntil ? `<span style="font-size:12px;color:var(--muted)"> (do ${escapeHtml(validUntil)})</span>` : ""}
                ${safeUrl ? ` <a class="item-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">↗</a>` : ""}
              </div>
            `;
          })
          .join("")}
      </div>
    `);
  }

  if (airMatches.length) {
    const measured = airMatches[0].station.measuredAt
      ? formatPlDateTime(airMatches[0].station.measuredAt)
      : (alertsBundle.updatedAt ? formatPlDateTime(alertsBundle.updatedAt) : "");

    blocks.push(`
      <div class="card" style="padding:10px 12px;margin-bottom:12px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:4px">
          <div style="font-size:11.5px;font-weight:700;letter-spacing:0.4px;color:var(--muted);text-transform:uppercase">
            Jakość powietrza (GIOŚ)${measured ? ` • ${escapeHtml(measured)}` : ""}
          </div>
          <a class="item-link" style="margin:0;font-size:12px" href="https://powietrze.gios.gov.pl/" target="_blank" rel="noopener">Mapa GIOŚ ↗</a>
        </div>
        ${airMatches.map((entry) => renderAirRowHtml(entry)).join("")}
      </div>
    `);
  }

  strip.classList.remove("hidden");
  strip.innerHTML = blocks.join("");
}

function renderNextMeetingCard() {
  const box = document.getElementById("nextMeetingCard");
  if (!box) return;

  const next = getNextUpcomingMeeting();
  if (!next) {
    box.innerHTML = "";
    box.style.display = "none";
    return;
  }

  const { ev, date } = next;
  const title = getItemTitle(ev);
  const jstName = getJstMeta(mapSourceToJst(ev)).name;
  const isKomisja = ev.k === "K" || /komisj/i.test(title);
  const kindLabel = isKomisja ? "NAJBLIŻSZA KOMISJA" : "NAJBLIŻSZA SESJA";
  const countdown = formatCountdown(date);
  const safeUrl = getItemUrl(ev);
  const dateText = getItemDate(ev);

  box.style.display = "block";
  box.innerHTML = `
    <div class="card" style="margin-bottom:14px;border-left:4px solid var(--accent)">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.5px;color:var(--accent);text-transform:uppercase;margin-bottom:4px">
        ${escapeHtml(kindLabel)} • ${escapeHtml(jstName.toUpperCase())}
      </div>
      <div style="font-size:16px;font-weight:700;margin-bottom:4px;line-height:1.35">
        ${escapeHtml(title)}
      </div>
      <div style="font-size:13px;color:var(--muted);margin-bottom:10px">
        ${escapeHtml(dateText)}${dateText ? " • " : ""}${escapeHtml(jstName)}
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <span style="display:inline-block;background:var(--accent);color:#fff;font-size:12.5px;font-weight:700;padding:5px 10px;border-radius:8px">
          ${escapeHtml(countdown)}
        </span>
        ${renderItemLinksHtml(ev, "Otwórz źródło", true)}
      </div>
    </div>
  `;
}

function renderNewsJstChips(allowed, baseItems) {
  const wrap = document.getElementById("newsJstChips");
  if (!wrap) return;

  if (activeNewsJstFilter !== "ALL" && !allowed.includes(activeNewsJstFilter)) {
    activeNewsJstFilter = "ALL";
  }

  const counts = {};
  for (const it of baseItems) {
    const id = mapSourceToJst(it);
    counts[id] = (counts[id] || 0) + 1;
  }

  wrap.innerHTML = [
    `<button type="button" class="chip ${activeNewsJstFilter === "ALL" ? "active" : ""}" data-jst-filter="ALL">Wszystkie (${baseItems.length})</button>`,
    ...allowed.map((id) => {
      const label = getJstMeta(id).short || id;
      return `<button type="button" class="chip ${activeNewsJstFilter === id ? "active" : ""}" data-jst-filter="${escapeHtml(id)}">${escapeHtml(label)} (${counts[id] || 0})</button>`;
    })
  ].join("");
}

function ensureNewsCatChipsContainer() {
  let wrap = document.getElementById("newsCatChips");
  if (wrap) return wrap;
  const jstWrap = document.getElementById("newsJstChips");
  if (!jstWrap || !jstWrap.parentNode) return null;

  const box = document.createElement("div");
  box.id = "newsFiltersBox";
  box.className = "news-filters-box";

  const jstGroup = document.createElement("div");
  jstGroup.className = "filter-group";
  const jstLabel = document.createElement("div");
  jstLabel.className = "filter-group-label";
  jstLabel.textContent = "Gminy";

  const catGroup = document.createElement("div");
  catGroup.className = "filter-group filter-group-cat";
  const catLabel = document.createElement("div");
  catLabel.className = "filter-group-label";
  catLabel.textContent = "Działy";

  wrap = document.createElement("div");
  wrap.id = "newsCatChips";
  wrap.className = "chip-row chip-strip news-cat-chips";

  jstWrap.parentNode.insertBefore(box, jstWrap);
  jstWrap.classList.add("chip-strip", "news-jst-chips");
  jstGroup.appendChild(jstLabel);
  jstGroup.appendChild(jstWrap);
  catGroup.appendChild(catLabel);
  catGroup.appendChild(wrap);
  box.appendChild(jstGroup);
  box.appendChild(catGroup);

  wrap.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-cat-filter]");
    if (!chip) return;
    activeNewsCatFilter = chip.dataset.catFilter || "ALL";
    renderNews();
  });
  return wrap;
}

function renderNewsCatChips(byJstItems) {
  const wrap = ensureNewsCatChipsContainer();
  if (!wrap) return;
  if (!byJstItems.length && activeNewsCatFilter === "ALL") {
    wrap.innerHTML = "";
    return;
  }

  const counts = {};
  for (const it of byJstItems) {
    const c = getItemCategory(it);
    counts[c] = (counts[c] || 0) + 1;
  }

  wrap.innerHTML = [
    `<button type="button" class="chip cat-chip ${activeNewsCatFilter === "ALL" ? "active" : ""}" data-cat-filter="ALL">Wszystkie działy (${byJstItems.length})</button>`,
    ...NEWS_CATEGORIES.map((c) => {
      const cnt = counts[c.id] || 0;
      return `<button type="button" class="chip cat-chip ${activeNewsCatFilter === c.id ? "active" : ""}" data-cat-filter="${escapeHtml(c.id)}">${escapeHtml(c.label)} (${cnt})</button>`;
    })
  ].join("");
}

function renderNews() {
  renderResidentAlertStrip();
  renderNextMeetingCard();

  const allowed = getActiveJst();
  const scope = document.getElementById("newsScope");
  const listEl = document.getElementById("entriesList");
  if (scope) scope.textContent = `Wybrane gminy: ${formatJstList(allowed)}`;

  if (!allowed.length) {
    renderNewsJstChips([], []);
    renderNewsCatChips([]);
    if (listEl) listEl.innerHTML = renderNoJstNotice();
    return;
  }

  const baseItems = getResidentBaseItems();
  renderNewsJstChips(allowed, baseItems);
  const byJstItems = getResidentFilteredByJst();
  renderNewsCatChips(byJstItems);
  if (!listEl) return;

  const items = getResidentFilteredItems().slice(0, 60);
  if (!items.length) {
    listEl.innerHTML = `<div class="notice">Brak wpisów dla wybranych gmin, działów i filtrów. Sprawdź ustawienia działów w ⚙️.</div>`;
    return;
  }

  listEl.innerHTML = items
    .map((it) => {
      const jstName = getJstMeta(mapSourceToJst(it)).name;
      const catId = getItemCategory(it);
      const catLabel = NEWS_CAT_BY_ID[catId]?.short || "";
      const pubDate = getItemDate(it);
      const summary = String(it.summary || "").trim();
      return `
        <article class="item-card">
          <div class="item-meta">
            <span class="badge">${escapeHtml(jstName)}</span>
            ${catLabel ? `<span class="badge badge-cat">${escapeHtml(catLabel)}</span>` : ""}
            ${pubDate ? `<span>${escapeHtml(pubDate)}</span>` : ""}
          </div>
          <h3 class="item-title">${escapeHtml(getItemTitle(it))}</h3>
          ${summary ? `<p class="item-summary">${escapeHtml(summary)}</p>` : ""}
          ${renderItemLinksHtml(it, "Otwórz źródło", false)}
        </article>
      `;
    })
    .join("");
}

function renderCalendar() {
  const allowed = getActiveJst();
  const scope = document.getElementById("calendarScope");
  const el = document.getElementById("eventsList");
  if (scope) scope.textContent = `Wybrane gminy: ${formatJstList(allowed)}`;

  document.querySelectorAll("#calendarTypeChips [data-cal-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.calFilter === activeCalendarFilter);
  });

  if (!el) return;
  if (!allowed.length) {
    el.innerHTML = renderNoJstNotice();
    return;
  }

  const events = getCombinedCalendarEvents().slice(0, 60);
  if (!events.length) {
    const msg =
      activeCalendarFilter === "CULTURE" && !culturalEventsData.length
        ? "Wydarzenia kulturalne i sportowe pojawią się po podpięciu pliku docs/data/events.json."
        : "Brak nadchodzących wydarzeń dla wybranych gmin.";
    el.innerHTML = `<div class="notice">${msg}</div>`;
    return;
  }

  el.innerHTML = events
    .map((ev, idx) => {
      const safeUrl = getItemUrl(ev);
      const jstName = getJstMeta(mapSourceToJst(ev)).name;
      const evDate = getItemDate(ev);
      const kindBadge = ev._kind === "CULTURE" ? "Kultura i sport" : "Urzędowe";
      const icsKey = `cal-${idx}`;
      icsEventMap.set(icsKey, ev);
      return `
        <article class="item-card">
          <div class="item-meta">
            <span class="badge">${escapeHtml(jstName)}</span>
            <span class="badge">${escapeHtml(kindBadge)}</span>
            ${evDate ? `<span>${escapeHtml(evDate)}</span>` : ""}
          </div>
          <h3 class="item-title">${escapeHtml(getItemTitle(ev))}</h3>
          ${ev.place ? `<p class="item-summary">${escapeHtml(ev.place)}</p>` : ""}
          <div style="display:flex;flex-direction:column;align-items:flex-start;gap:8px;margin-top:8px">
            ${renderItemLinksHtml(ev, "Otwórz źródło", true)}
            <button type="button" class="btn sm secondary" data-ics-key="${escapeHtml(icsKey)}">${escapeHtml(getAddToCalendarLabel())}</button>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderTouristAlerts() {
  const allowed = getActiveJst();
  const scope = document.getElementById("alertsScope");
  const alertsEl = document.getElementById("touristAlertsList");
  const noticesEl = document.getElementById("touristNoticesList");
  if (scope) scope.textContent = `Wybrane gminy: ${formatJstList(allowed)}`;

  if (!allowed.length) {
    if (alertsEl) alertsEl.innerHTML = renderNoJstNotice();
    if (noticesEl) noticesEl.innerHTML = "";
    return;
  }

  if (alertsEl) {
    const parts = [];
    const active = getActiveAlerts();
    const updatedLabel = alertsBundle.updatedAt ? formatPlDateTime(alertsBundle.updatedAt) : "";

    if (active.length) {
      parts.push(active.map(renderAlertCard).join(""));
    } else {
      parts.push(
        `<div class="notice">Brak aktywnych ostrzeżeń (IMGW, GIOŚ, GOPR, GDDKiA, awarie) dla wybranych gmin.${updatedLabel ? ` Stan z ${escapeHtml(updatedLabel)}.` : ""}</div>`
      );
    }

    // Jakość powietrza GIOŚ — stacje dopasowane do wybranych gmin na górze, reszta powiatu niżej
    const allAir = alertsBundle.conditions?.air || [];
    if (allAir.length) {
      const matched = getAirForSelectedJst(allowed);
      const matchedKeys = new Set(matched.map((m) => String(m.station.id ?? m.station.station)));
      const otherStations = allAir
        .filter((st) => !matchedKeys.has(String(st.id ?? st.station)))
        .map((st) => ({ station: st, isNearest: false }));

      parts.push(`
        <div class="card" style="padding:12px;margin-top:12px;margin-bottom:12px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:4px">
            <div style="font-size:12px;font-weight:700;letter-spacing:0.4px;color:var(--muted);text-transform:uppercase">
              Powietrze — ${escapeHtml(activeRegion.name || "Powiat")} (GIOŚ)
            </div>
            <a class="item-link" style="margin:0;font-size:12px" href="https://powietrze.gios.gov.pl/" target="_blank" rel="noopener">Mapa GIOŚ ↗</a>
          </div>
          ${matched.map((e) => renderAirRowHtml(e, e.isNearest ? "najbliższa stacja" : "")).join("")}
          ${otherStations.map((e) => renderAirRowHtml(e)).join("")}
        </div>
      `);
    }

    // Stany rzek IMGW Hydro
    const hydro = alertsBundle.conditions?.hydro || [];
    if (hydro.length) {
      parts.push(`
        <div class="card" style="padding:12px;margin-bottom:12px">
          <details>
            <summary style="cursor:pointer;font-size:13.5px;font-weight:700">
              Stany rzek — IMGW Hydro (${hydro.length} stacji)
            </summary>
            <div style="margin-top:8px">
              ${hydro
                .map((h) => {
                  const level = h.waterLevelCm !== null && h.waterLevelCm !== undefined
                    ? `${escapeHtml(h.waterLevelCm)} cm`
                    : "brak danych";
                  const when = h.measuredAt ? formatPlDateTime(h.measuredAt) : "";
                  return `
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-top:1px solid var(--border);font-size:13px">
                      <div>
                        <strong>${escapeHtml(h.station || "Stacja")}</strong>
                        ${h.river ? `<span style="color:var(--muted)"> • ${escapeHtml(h.river)}</span>` : ""}
                        ${when ? `<div style="font-size:11.5px;color:var(--muted)">Pomiar: ${escapeHtml(when)}</div>` : ""}
                      </div>
                      <span class="badge">${level}</span>
                    </div>
                  `;
                })
                .join("")}
              <div style="margin-top:8px">
                <a class="item-link" style="margin:0" href="https://hydro.imgw.pl/" target="_blank" rel="noopener">Pełna mapa IMGW Hydro ↗</a>
              </div>
            </div>
          </details>
        </div>
      `);
    }

    // Szybkie linki do służb i przewoźników
    const links = alertsBundle.quickLinks || [];
    if (links.length) {
      parts.push(`
        <div class="card" style="padding:12px;margin-bottom:12px">
          <details>
            <summary style="cursor:pointer;font-size:13.5px;font-weight:700">
              Szybkie źródła (góry, drogi, awarie, transport)
            </summary>
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px">
              ${links
                .map((l) => {
                  const safeUrl = sanitizeUrl(l.url);
                  if (!safeUrl) return "";
                  return `<a class="btn sm secondary" style="text-decoration:none" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">${escapeHtml(l.name || l.code)} ↗</a>`;
                })
                .join("")}
            </div>
          </details>
        </div>
      `);
    }

    alertsEl.innerHTML = parts.join("");
  }

  if (noticesEl) {
    const notices = getTouristKeywordNotices();
    if (!notices.length) {
      noticesEl.innerHTML = `<div class="notice">Brak bieżących komunikatów z BIP pasujących do filtrów turystycznych dla wybranych gmin.</div>`;
    } else {
      noticesEl.innerHTML = notices
        .map((it) => {
          const safeUrl = getItemUrl(it);
          const jstName = getJstMeta(mapSourceToJst(it)).name;
          const pubDate = getItemDate(it);
          const summary = String(it.summary || "").trim();
          return `
            <article class="item-card">
              <div class="item-meta">
                <span class="badge">${escapeHtml(jstName)}</span>
                ${pubDate ? `<span>${escapeHtml(pubDate)}</span>` : ""}
              </div>
              <h3 class="item-title">${escapeHtml(getItemTitle(it))}</h3>
              ${summary ? `<p class="item-summary">${escapeHtml(summary)}</p>` : ""}
              ${safeUrl ? `<a class="item-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">Otwórz źródło ↗</a>` : ""}
            </article>
          `;
        })
        .join("");
    }
  }
}

const PLACE_CAT_COLORS = {
  sights: "#dc2626",
  sport: "#2563eb",
  culture: "#9333ea",
  nature: "#16a34a",
  stay: "#d97706"
};

function getFilteredPlaces() {
  const allowed = getActiveJst();
  if (!allowed.length) return [];
  return placesData.filter((p) => {
    if (!matchesSelectedJst(p.jst, allowed)) return false;
    if (activePlaceCategory !== "ALL" && String(p.category || "") !== activePlaceCategory) return false;
    return true;
  });
}

function renderPlacesMap(filtered) {
  const wrap = document.getElementById("placesMapWrap");
  const mapEl = document.getElementById("placesMap");
  if (!mapEl || typeof window.L === "undefined") return;

  const allowed = getActiveJst();
  if (wrap) wrap.classList.toggle("hidden", !allowed.length);
  if (!allowed.length) return;

  if (!placesMap) {
    placesMap = L.map(mapEl, { zoomControl: true, preferCanvas: true }).setView(getRegionMapCenter(), getRegionMapZoom());
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      attribution: "&copy; OpenStreetMap"
    }).addTo(placesMap);
  }

  if (placesMarkersLayer && placesMap.hasLayer(placesMarkersLayer)) {
    placesMap.removeLayer(placesMarkersLayer);
  }

  const group = L.layerGroup();
  const bounds = [];

  for (const p of filtered) {
    if (typeof p.lat !== "number" || typeof p.lng !== "number") continue;
    const color = PLACE_CAT_COLORS[p.category] || "#0284c7";
    const safeMap = sanitizeUrl(p.mapUrl || "");
    const safeUrl = p.tier === "basic" ? "" : sanitizeUrl(p.url || "");
    const jstName = getJstMeta(mapCodeToJst(p.jst)).short;

    const marker = L.circleMarker([p.lat, p.lng], {
      radius: 8,
      color: "#ffffff",
      weight: 2,
      fillColor: color,
      fillOpacity: 0.92
    });

    const links = [
      safeMap ? `<a href="${escapeHtml(safeMap)}" target="_blank" rel="noopener">Nawiguj ↗</a>` : "",
      safeUrl ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">Strona ↗</a>` : ""
    ].filter(Boolean).join(" &nbsp;•&nbsp; ");

    marker.bindPopup(`
      <div style="font-size:13px;line-height:1.4;min-width:185px">
        <strong>${escapeHtml(p.name || "Obiekt")}</strong><br/>
        <span style="color:#475569">${escapeHtml(p.categoryLabel || "")}${jstName ? ` • ${escapeHtml(jstName)}` : ""}</span>
        ${p.address ? `<div style="margin-top:3px;font-size:12px;color:#475569">${escapeHtml(p.address)}</div>` : ""}
        ${links ? `<div style="margin-top:6px;font-weight:600">${links}</div>` : ""}
      </div>
    `);
    group.addLayer(marker);
    bounds.push([p.lat, p.lng]);
  }

  placesMarkersLayer = group.addTo(placesMap);

  if (bounds.length === 1) {
    placesMap.setView(bounds[0], 14);
  } else if (bounds.length > 1) {
    placesMap.fitBounds(bounds, { padding: [24, 24], maxZoom: 14 });
  } else {
    placesMap.setView(getRegionMapCenter(), getRegionMapZoom());
  }
}

function renderTouristPlaces() {
  const allowed = getActiveJst();
  const scope = document.getElementById("placesScope");
  const listEl = document.getElementById("placesList");
  const evEl = document.getElementById("touristEventsList");
  const mapWrap = document.getElementById("placesMapWrap");
  if (scope) scope.textContent = `Wybrane gminy: ${formatJstList(allowed)}`;

  document.querySelectorAll("#placesCatChips [data-place-cat]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.placeCat === activePlaceCategory);
  });

  if (!allowed.length) {
    if (mapWrap) mapWrap.classList.add("hidden");
    if (listEl) listEl.innerHTML = renderNoJstNotice();
    if (evEl) evEl.innerHTML = "";
    return;
  }

  const filtered = getFilteredPlaces();
  if (currentTab === "places") {
    renderPlacesMap(filtered);
    setTimeout(() => placesMap?.invalidateSize(), 80);
  }

  if (listEl) {

    if (!filtered.length) {
      listEl.innerHTML = placesData.length
        ? `<div class="notice">Brak obiektów w wybranej kategorii dla zaznaczonych gmin.</div>`
        : `<div class="notice">Katalog miejsc i obiektów (zabytki, sport, kultura, punkty widokowe, kąpieliska, noclegi i gastronomia) zostanie zasilony z pliku <code>docs/data/places.json</code>.</div>`;
    } else {
      listEl.innerHTML = filtered
        .map((p) => {
          const safeMapUrl = sanitizeUrl(p.mapUrl || "");
          const safeUrl = p.tier === "basic" ? "" : sanitizeUrl(p.url || "");
          const jstName = getJstMeta(mapCodeToJst(p.jst)).name;
          const links = [
            safeMapUrl
              ? `<a class="item-link" style="margin:0" href="${escapeHtml(safeMapUrl)}" target="_blank" rel="noopener">Mapa ↗</a>`
              : "",
            safeUrl
              ? `<a class="item-link" style="margin:0" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">Strona ↗</a>`
              : ""
          ]
            .filter(Boolean)
            .join("");

          return `
            <article class="item-card">
              <div class="item-meta">
                <span class="badge">${escapeHtml(jstName)}</span>
                ${p.categoryLabel ? `<span class="badge">${escapeHtml(p.categoryLabel)}</span>` : ""}
              </div>
              <h3 class="item-title">${escapeHtml(p.name || "Obiekt")}</h3>
              ${p.desc ? `<p class="item-summary">${escapeHtml(p.desc)}</p>` : ""}
              ${p.address ? `<div class="help-sub" style="margin-bottom:6px">${escapeHtml(p.address)}</div>` : ""}
              ${links ? `<div style="display:flex;flex-wrap:wrap;gap:14px;margin-top:6px">${links}</div>` : ""}
            </article>
          `;
        })
        .join("");
    }
  }

  if (evEl) {
    const cultural = getCulturalEvents().slice(0, 20);
    if (!cultural.length) {
      evEl.innerHTML = `<div class="notice">Kalendarz wydarzeń kulturalnych i sportowych (MOK/GOK, CTS/OSiR, muzea) zostanie zasilony z pliku <code>docs/data/events.json</code>.</div>`;
    } else {
      evEl.innerHTML = cultural
        .map(({ ev }, idx) => {
          const safeUrl = getItemUrl(ev);
          const jstName = getJstMeta(mapSourceToJst(ev)).name;
          const icsKey = `tur-${idx}`;
          icsEventMap.set(icsKey, ev);
          return `
            <article class="item-card">
              <div class="item-meta">
                <span class="badge">${escapeHtml(jstName)}</span>
                ${getItemDate(ev) ? `<span>${escapeHtml(getItemDate(ev))}</span>` : ""}
              </div>
              <h3 class="item-title">${escapeHtml(getItemTitle(ev))}</h3>
              ${ev.place ? `<p class="item-summary">${escapeHtml(ev.place)}</p>` : ""}
              <div style="display:flex;flex-direction:column;align-items:flex-start;gap:8px;margin-top:8px">
                ${safeUrl ? `<a class="item-link" style="margin:0" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">Szczegóły ↗</a>` : ""}
                <button type="button" class="btn sm secondary" data-ics-key="${escapeHtml(icsKey)}">${escapeHtml(getAddToCalendarLabel())}</button>
              </div>
            </article>
          `;
        })
        .join("");
    }
  }
}

async function ensureRoadsGeoLoaded() {
  if (roadsGeoLoaded) return;
  roadsGeoLoaded = true;
  const geoCfg = activeRegion?.roadsGeo || {};
  const [dkdw, mnr, gnr, bounds, solectwa] = await Promise.all([
    geoCfg.dkdw ? fetchJsonOptional(regionDataPath(geoCfg.dkdw)) : Promise.resolve(null),
    geoCfg.mnr ? fetchJsonOptional(regionDataPath(geoCfg.mnr)) : Promise.resolve(null),
    geoCfg.gnr ? fetchJsonOptional(regionDataPath(geoCfg.gnr)) : Promise.resolve(null),
    geoCfg.boundaries ? fetchJsonOptional(regionDataPath(geoCfg.boundaries)) : Promise.resolve(null),
    geoCfg.solectwa ? fetchJsonOptional(regionDataPath(geoCfg.solectwa)) : Promise.resolve(null)
  ]);
  roadsDkDwGeo = dkdw;
  roadsMnrGeo = mnr;
  roadsGnrGeo = gnr;
  boundariesGeo = bounds;
  solectwaGnrData = solectwa;
}

function getRoadManagerById(id) {
  if (!id) return null;
  const aliases = {
    zdp: "zdp-klodzko",
    mnr: "um-nowa-ruda",
    gnr: "gnr"
  };
  const target = aliases[id] || id;
  return (roadsData?.managers || []).find((m) => m.id === id || m.id === target) || null;
}

function normalizeVillageName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/\bkł\.?\b/g, "kłodzka")
    .replace(/\s+/g, " ")
    .trim();
}

const KOSZYN_ROAD_NUMBERS = new Set(["120388D", "120389D", "120390D"]);

function getFeatureMidpointLatLng(geom) {
  if (!geom || !geom.coordinates) return null;
  const pts =
    geom.type === "MultiLineString"
      ? geom.coordinates.flat()
      : geom.type === "LineString"
        ? geom.coordinates
        : [];
  if (!pts.length) return null;
  const mid = pts[Math.floor(pts.length / 2)];
  return Array.isArray(mid) && mid.length >= 2 ? { lat: mid[1], lng: mid[0] } : null;
}

function isKoszynArea(props) {
  const roadNo = String(props?.r || "").trim().toUpperCase();
  return KOSZYN_ROAD_NUMBERS.has(roadNo);
}

function resolveRoadVillage(props, point) {
  if (isKoszynArea(props, point)) return "Koszyn";
  return props?.v || "";
}

function findSolectwoForRoad(props, point = null) {
  const villages = solectwaGnrData?.villages;
  if (!Array.isArray(villages) || !villages.length) return null;

  const vNorm = normalizeVillageName(resolveRoadVillage(props, point));
  if (vNorm) {
    const exact = villages.find((item) => normalizeVillageName(item.village) === vNorm);
    if (exact) return exact;
    const partial = villages.find((item) => {
      const iv = normalizeVillageName(item.village);
      return iv && (vNorm.includes(iv) || iv.includes(vNorm));
    });
    if (partial) return partial;
  }

  const hay = normalizeVillageName(`${props?.n || ""} ${props?.r || ""}`);
  if (!hay) return null;
  return villages.find((item) => {
    const iv = normalizeVillageName(item.village);
    return iv && hay.includes(iv);
  }) || null;
}

function buildRoadPopupHtml(props, point = null) {
  const catLabels = {
    national: "Droga krajowa",
    regional: "Droga wojewódzka",
    county: "Droga powiatowa",
    municipal: "Droga gminna",
    internal: "Droga wewnętrzna"
  };
  const mgr = getRoadManagerById(props.m);
  const title = [props.r, props.n].filter(Boolean).join(" — ") || catLabels[props.c] || "Droga";
  const tel = mgr?.phone ? sanitizeTel(mgr.phone) : "";
  const url = mgr?.url ? sanitizeUrl(mgr.url) : "";
  const villageName = resolveRoadVillage(props, point);
  const solectwo = props.m === "gnr" ? findSolectwoForRoad(props, point) : null;
  const solectwoPhones = solectwo
    ? [solectwo.mobile, solectwo.phone]
        .filter(Boolean)
        .map((p) => `<a href="tel:${escapeHtml(sanitizeTel(p))}" style="font-weight:700">📞 ${escapeHtml(p)}</a>`)
        .join(" ")
    : "";
  const solectwaUrl = sanitizeUrl(solectwaGnrData?.sourceUrl || "https://gmina.nowaruda.pl/artykuly/solectwa-1");

  const primaryBlock = solectwo
    ? `
      <div style="margin-top:5px;padding-top:5px;border-top:1px solid #e2e8f0">
        <div><strong>Sołtys (${escapeHtml(solectwo.village)}):</strong> ${escapeHtml(solectwo.leader)}</div>
        <div style="margin-top:4px;display:flex;gap:10px;flex-wrap:wrap">${solectwoPhones}</div>
        ${tel ? `<div style="margin-top:5px;font-size:11.5px;color:#475569">Brak kontaktu / reklamacje (UG ITOŚ): <a href="tel:${escapeHtml(tel)}">${escapeHtml(mgr.phone)}</a></div>` : ""}
      </div>
      <div style="margin-top:6px;display:flex;gap:10px;flex-wrap:wrap">
        ${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">Zasady ZUD ↗</a>` : ""}
      </div>
    `
    : `
      ${mgr ? `<div style="margin-top:4px">${escapeHtml(mgr.name)}</div>` : (props.c === "internal" ? `<div style="margin-top:4px">Zarządca: właściciel terenu / wspólnota / gmina (droga niepubliczna)</div>` : "")}
      <div style="margin-top:6px;display:flex;gap:10px;flex-wrap:wrap">
        ${tel ? `<a href="tel:${escapeHtml(tel)}" style="font-weight:700">📞 ${escapeHtml(mgr.phone)}</a>` : ""}
        ${props.m === "gnr" && solectwaUrl ? `<a href="${escapeHtml(solectwaUrl)}" target="_blank" rel="noopener">Sołtysi ↗</a>` : ""}
        ${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">Strona ↗</a>` : ""}
      </div>
    `;

  return `
    <div style="font-size:13px;line-height:1.4;min-width:190px">
      <strong>${escapeHtml(title)}</strong><br/>
      <span style="color:#475569">${escapeHtml(catLabels[props.c] || "")}${villageName ? ` • ${escapeHtml(villageName)}` : ""}</span>
      ${props.z ? `<br/><span>Standard ZUD: <strong>${escapeHtml(props.z)}</strong></span>` : ""}
      ${primaryBlock}
      ${props.id ? `<div style="margin-top:4px;font-size:10.5px;color:#94a3b8">ID: ${escapeHtml(props.id)}</div>` : ""}
    </div>
  `;
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistanceLabel(meters) {
  if (!Number.isFinite(meters)) return "";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
}

function pointToSegmentMeters(lat, lng, lat1, lng1, lat2, lng2) {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const mPerDegLat = 111132;
  const mPerDegLng = 111320 * cosLat;
  const x = 0;
  const y = 0;
  const x1 = (lng1 - lng) * mPerDegLng;
  const y1 = (lat1 - lat) * mPerDegLat;
  const x2 = (lng2 - lng) * mPerDegLng;
  const y2 = (lat2 - lat) * mPerDegLat;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0) {
    t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lenSq));
  }
  const px = x1 + t * dx;
  const py = y1 + t * dy;
  return Math.hypot(x - px, y - py);
}

function minDistToGeometryMeters(lat, lng, geom) {
  if (!geom || !geom.coordinates) return Infinity;
  let best = Infinity;
  const lines =
    geom.type === "LineString"
      ? [geom.coordinates]
      : geom.type === "MultiLineString"
        ? geom.coordinates
        : [];
  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i++) {
      const [lng1, lat1] = line[i];
      const [lng2, lat2] = line[i + 1];
      const d = pointToSegmentMeters(lat, lng, lat1, lng1, lat2, lng2);
      if (d < best) best = d;
    }
  }
  return best;
}

function pointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = (yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function findMunicipalityForPoint(lat, lng) {
  const feats = boundariesGeo?.features;
  if (!Array.isArray(feats)) return "";
  for (const f of feats) {
    if (f.properties?.t !== "gmina") continue;
    const geom = f.geometry;
    if (!geom || !geom.coordinates) continue;
    const polys =
      geom.type === "Polygon"
        ? [geom.coordinates]
        : geom.type === "MultiPolygon"
          ? geom.coordinates
          : [];
    for (const poly of polys) {
      if (poly.length && pointInRing(lng, lat, poly[0])) {
        const inHole = poly.slice(1).some((hole) => pointInRing(lng, lat, hole));
        if (!inHole) return f.properties?.n || "";
      }
    }
  }
  return "";
}

function findNearestRoadFeature(lat, lng, maxDistM = 250, onlyActive = false) {
  const collections = [
    { geo: roadsMnrGeo, source: "mnr" },
    { geo: roadsGnrGeo, source: "gnr" },
    { geo: roadsDkDwGeo, source: "dkdw" }
  ];
  let best = null;
  for (const { geo, source } of collections) {
    if (onlyActive && !activeRoadLayers[source]) continue;
    const feats = geo?.features;
    if (!Array.isArray(feats)) continue;
    for (const f of feats) {
      const d = minDistToGeometryMeters(lat, lng, f.geometry);
      if (d <= maxDistM && (!best || d < best.distanceM)) {
        best = { feature: f, distanceM: d, source };
      }
    }
  }
  return best;
}

function renderGpsLocationBar() {
  const bar = document.getElementById("gpsLocationBar");
  if (!bar) return;

  if (!userLocationActive || !userCoords) {
    bar.innerHTML = "";
    bar.classList.add("hidden");
    return;
  }

  const { lat, lng, accuracy } = userCoords;
  const muni = findMunicipalityForPoint(lat, lng);
  const nearest = findNearestRoadFeature(lat, lng, 250);

  const catLabels = {
    national: "Droga krajowa",
    regional: "Droga wojewódzka",
    county: "Droga powiatowa",
    municipal: "Droga gminna",
    internal: "Droga wewnętrzna"
  };

  if (!nearest) {
    bar.classList.remove("hidden");
    bar.innerHTML = `
      <div class="card" style="margin:0;padding:10px 12px;border-left:4px solid #2563eb;font-size:13px;line-height:1.45">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.4px;color:#2563eb;text-transform:uppercase;margin-bottom:3px">
          Twoja lokalizacja GPS (±${Math.round(accuracy || 0)} m)
        </div>
        ${(accuracy || 0) > 40 ? `<div style="margin:0 0 5px;padding:4px 8px;border-radius:6px;background:rgba(217,119,6,0.16);border:1px solid rgba(217,119,6,0.45);color:#fbbf24;font-size:12px;font-weight:600">⚠ Słaby sygnał GPS — przybliżona lokalizacja (np. wewnątrz budynku).</div>` : ""}
        <div><strong>Miejscowość / gmina:</strong> ${escapeHtml(muni || `Poza granicami: ${activeRegion.name || "regionu"}`)}</div>
        <div style="color:var(--muted);margin-top:2px">W promieniu 250 m nie znaleziono wczytanej drogi z bazy BDOT10k.</div>
      </div>
    `;
    return;
  }

  const props = nearest.feature.properties || {};
  const gpsPoint = { lat, lng };
  const locality = resolveRoadVillage(props, gpsPoint) || muni || (activeRegion.name || "Powiat");
  const roadLabel = [props.r, props.n].filter(Boolean).join(" — ") || catLabels[props.c] || "Droga";
  const catLabel = catLabels[props.c] || "";
  const mgr = getRoadManagerById(props.m);
  const solectwo = props.m === "gnr" ? findSolectwoForRoad(props, gpsPoint) : null;
  const mgrLabel = mgr
    ? mgr.name
    : props.c === "internal"
      ? "Właściciel terenu / wspólnota / gmina (droga wewnętrzna)"
      : "Brak danych o zarządcy";

  const tel = mgr?.phone ? sanitizeTel(mgr.phone) : "";
  let contactHtml = "";
  if (solectwo) {
    const phones = [solectwo.mobile, solectwo.phone]
      .filter(Boolean)
      .map((p) => `<a class="phone-btn" style="padding:4px 10px;font-size:12.5px" href="tel:${escapeHtml(sanitizeTel(p))}">📞 ${escapeHtml(p)}</a>`)
      .join(" ");
    contactHtml = `
      <div><strong>Zimowe utrzymanie:</strong> Sołtys (${escapeHtml(solectwo.village)}) — ${escapeHtml(solectwo.leader)}</div>
      <div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${phones}
        ${tel ? `<span style="font-size:12px;color:var(--muted)">UG: <a href="tel:${escapeHtml(tel)}" style="color:var(--accent);font-weight:600">${escapeHtml(mgr.phone)}</a></span>` : ""}
      </div>
    `;
  } else if (tel) {
    contactHtml = `
      <div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <strong>Zimowe utrzymanie:</strong>
        <a class="phone-btn" style="padding:4px 10px;font-size:12.5px" href="tel:${escapeHtml(tel)}">📞 ${escapeHtml(mgr.phone)}</a>
      </div>
    `;
  } else if (props.c === "internal") {
    contactHtml = `<div style="margin-top:2px;color:var(--muted)">Zimowe utrzymanie należy do właściciela terenu lub zarządcy nieruchomości.</div>`;
  }

  bar.classList.remove("hidden");
  bar.innerHTML = `
    <div class="card" style="margin:0;padding:10px 12px;border-left:4px solid #2563eb;font-size:13px;line-height:1.45">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">
        <span style="font-size:11px;font-weight:700;letter-spacing:0.4px;color:#2563eb;text-transform:uppercase">
          Twoja lokalizacja GPS (±${Math.round(accuracy || 0)} m)
        </span>
        <span style="font-size:11.5px;color:var(--muted)">~${Math.round(nearest.distanceM)} m do osi drogi</span>
      </div>
      ${(accuracy || 0) > 40 ? `<div style="margin:2px 0 6px;padding:4px 8px;border-radius:6px;background:rgba(217,119,6,0.16);border:1px solid rgba(217,119,6,0.45);color:#fbbf24;font-size:12px;font-weight:600">⚠ Słaby sygnał GPS — przybliżona lokalizacja (np. wewnątrz budynku), wskazana ulica może być obok.</div>` : ""}
      <div><strong>Miejscowość:</strong> ${escapeHtml(locality)}</div>
      <div><strong>Ulica / droga:</strong> ${escapeHtml(roadLabel)}${catLabel ? ` <span style="color:var(--muted)">(${escapeHtml(catLabel)})</span>` : ""}</div>
      <div><strong>Zarządca:</strong> ${escapeHtml(mgrLabel)}</div>
      ${contactHtml}
    </div>
  `;
}

function syncLocateButtonUi() {
  const btn = document.getElementById("btnLocateMe");
  if (btn) btn.classList.toggle("active", Boolean(userLocationActive));
}

function stopGpsWatch() {
  if (gpsWatchId !== null && navigator.geolocation?.clearWatch) {
    navigator.geolocation.clearWatch(gpsWatchId);
  }
  gpsWatchId = null;
  gpsHasCenteredOnce = false;
}

function toggleUserLocationOnMap() {
  if (!roadsMap) return;

  if (userLocationActive || gpsWatchId !== null) {
    stopGpsWatch();
    if (userLocationLayer && roadsMap.hasLayer(userLocationLayer)) {
      roadsMap.removeLayer(userLocationLayer);
    }
    userLocationActive = false;
    userCoords = null;
    syncLocateButtonUi();
    renderGpsLocationBar();
    renderRoadsMap();
    setStatus("Ukryto pozycję na mapie.");
    return;
  }

  if (!navigator.geolocation) {
    setStatus("Przeglądarka nie obsługuje geolokalizacji.");
    return;
  }

  setStatus("Pobieranie pozycji…");
  gpsHasCenteredOnce = false;
  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      const acc = Math.round(accuracy || 0);
      userCoords = { lat: latitude, lng: longitude, accuracy: accuracy || 0 };

      if (userLocationLayer && roadsMap.hasLayer(userLocationLayer)) {
        roadsMap.removeLayer(userLocationLayer);
      }

      const dot = L.circleMarker([latitude, longitude], {
        radius: 8,
        color: "#ffffff",
        weight: 2.5,
        fillColor: "#2563eb",
        fillOpacity: 1
      }).bindPopup(`Twoja pozycja (±${acc} m)`);

      const ring = L.circle([latitude, longitude], {
        radius: Math.min(Math.max(accuracy || 25, 15), 1500),
        color: "#2563eb",
        weight: 1,
        fillColor: "#3b82f6",
        fillOpacity: 0.14
      });

      userLocationLayer = L.layerGroup([ring, dot]).addTo(roadsMap);
      userLocationActive = true;
      syncLocateButtonUi();
      renderGpsLocationBar();

      if (!gpsHasCenteredOnce) {
        gpsHasCenteredOnce = true;
        roadsMap.flyTo([latitude, longitude], 17, { duration: 0.9 });
      }
      renderRoadsMap();
      setStatus(`Pozycja GPS (±${acc} m)`);
    },
    (err) => {
      stopGpsWatch();
      userLocationActive = false;
      userCoords = null;
      syncLocateButtonUi();
      renderGpsLocationBar();
      const msg =
        err.code === 1
          ? "Brak zgody na lokalizację."
          : "Nie udało się ustalić pozycji.";
      setStatus(msg);
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
  );
}

function renderRoadsMap() {
  const mapEl = document.getElementById("roadsMap");
  if (!mapEl || typeof window.L === "undefined") return;

  if (!roadsMap) {
    roadsMap = L.map(mapEl, { zoomControl: true }).setView(getRegionMapCenter(), getRegionMapZoom());
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      attribution: "&copy; OpenStreetMap"
    }).addTo(roadsMap);

    // Tolerancja kliknięcia/dotknięcia w pobliżu drogi (~26 px) — wygodniejsze na telefonie
    roadsMap.on("click", (e) => {
      const { lat, lng } = e.latlng;
      const zoom = roadsMap.getZoom();
      const metersPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
      const toleranceM = Math.max(12, Math.min(350, metersPerPx * 26));
      const nearest = findNearestRoadFeature(lat, lng, toleranceM, true);
      if (nearest) {
        L.popup()
          .setLatLng(e.latlng)
          .setContent(buildRoadPopupHtml(nearest.feature.properties || {}, e.latlng))
          .openOn(roadsMap);
      }
    });
  }

  // Wyczyść poprzednie warstwy
  Object.values(roadsLayers).forEach((layer) => {
    if (layer && roadsMap.hasLayer(layer)) roadsMap.removeLayer(layer);
  });

  const styleByCat = {
    national: { color: "#dc2626", weight: 8, opacity: 0.92 },
    regional: { color: "#f59e0b", weight: 7, opacity: 0.92 },
    county: { color: "#2563eb", weight: 6, opacity: 0.9 },
    municipal: { color: "#9333ea", weight: 4.5, opacity: 0.88 },
    internal: { color: "#7c3aed", weight: 3, opacity: 0.9, dashArray: "5 5" }
  };

  if (activeRoadLayers.boundaries && boundariesGeo) {
    roadsLayers.boundaries = L.geoJSON(boundariesGeo, {
      style: (f) =>
        f.properties?.t === "powiat"
          ? { color: "#0f172a", weight: 3, opacity: 0.85, fill: false, interactive: false }
          : { color: "#475569", weight: 1.5, opacity: 0.75, dashArray: "4 4", fillOpacity: 0.01 },
      onEachFeature: (f, layer) => {
        if (f.properties?.t !== "powiat" && f.properties?.n) {
          layer.bindTooltip(f.properties.n, { sticky: true, direction: "top" });
        }
      }
    }).addTo(roadsMap);
    roadsLayers.boundaries.bringToBack();
  }

  const bindRoadFeature = (f, layer) => {
    layer.bindPopup(buildRoadPopupHtml(f.properties || {}, getFeatureMidpointLatLng(f.geometry)));
    layer.on("click", (ev) => L.DomEvent.stopPropagation(ev));
  };

  if (activeRoadLayers.dkdw && roadsDkDwGeo) {
    roadsLayers.dkdw = L.geoJSON(roadsDkDwGeo, {
      style: (f) => styleByCat[f.properties?.c] || styleByCat.regional,
      onEachFeature: bindRoadFeature
    }).addTo(roadsMap);
  }

  const allowed = getActiveJst();
  if (activeRoadLayers.mnr && roadsMnrGeo) {
    roadsLayers.mnr = L.geoJSON(roadsMnrGeo, {
      style: (f) => styleByCat[f.properties?.c] || styleByCat.municipal,
      onEachFeature: bindRoadFeature
    }).addTo(roadsMap);
  }

  if (activeRoadLayers.gnr && roadsGnrGeo) {
    roadsLayers.gnr = L.geoJSON(roadsGnrGeo, {
      style: (f) => styleByCat[f.properties?.c] || styleByCat.municipal,
      onEachFeature: bindRoadFeature
    }).addTo(roadsMap);
  }

  if (activeRoadLayers.parkings && roadsData?.parkings) {
    const group = L.layerGroup();
    const filteredPkg = roadsData.parkings.filter((p) => matchesSelectedJst(p.jst, allowed));
    for (const p of filteredPkg) {
      if (typeof p.lat !== "number" || typeof p.lng !== "number") continue;
      const safeMap = sanitizeUrl(p.mapUrl || "");
      const badge = p.type === "spp" ? "SPP" : "Parking";
      const marker = L.circleMarker([p.lat, p.lng], {
        radius: 7,
        color: "#0e243d",
        weight: 2,
        fillColor: p.type === "spp" ? "#0284c7" : "#7c3aed",
        fillOpacity: 0.9
      });
      const distLabel = userCoords
        ? formatDistanceLabel(distanceMeters(userCoords.lat, userCoords.lng, p.lat, p.lng))
        : "";

      marker.bindPopup(`
        <div style="font-size:13px;line-height:1.4">
          <strong>${escapeHtml(p.name)}</strong> (${badge})<br/>
          ${distLabel ? `<div style="font-weight:600;color:#2563eb;margin:2px 0">Odległość: ${escapeHtml(distLabel)}</div>` : ""}
          ${p.desc ? `<span style="color:#475569">${escapeHtml(p.desc)}</span><br/>` : ""}
          ${safeMap ? `<a href="${escapeHtml(safeMap)}" target="_blank" rel="noopener">Nawiguj w Google Maps ↗</a>` : ""}
        </div>
      `);
      marker.on("click", (ev) => L.DomEvent.stopPropagation(ev));
      group.addLayer(marker);
    }
    roadsLayers.parkings = group.addTo(roadsMap);
  }

  renderGpsLocationBar();
}

function renderRoads() {
  const allowed = getActiveJst();
  const heading = document.getElementById("roadsHeading");
  const scope = document.getElementById("roadsScope");
  const alertsEl = document.getElementById("roadsAlertsList");
  const managersEl = document.getElementById("roadsManagersList");
  const parkingsEl = document.getElementById("roadsParkingsList");

  if (heading) {
    heading.textContent = state.activeView === "tourist" ? "Drogi, utrudnienia i parkingi" : "Drogi i utrzymanie (ZUD)";
  }
  if (scope) scope.textContent = `Wybrane gminy: ${formatJstList(allowed)}`;

  document.querySelectorAll("#roadsLayerChips [data-road-layer]").forEach((btn) => {
    const key = btn.dataset.roadLayer;
    btn.classList.toggle("active", Boolean(activeRoadLayers[key]));
  });

  if (alertsEl) {
    const roadAlerts = getActiveAlerts("road");
    alertsEl.innerHTML = roadAlerts.length ? roadAlerts.map(renderAlertCard).join("") : "";
  }

  if (managersEl) {
    const managers = (roadsData?.managers || []).filter((m) => matchesSelectedJst(m.jst, allowed));
    managersEl.innerHTML = managers.length
      ? managers
          .map((m) =>
            renderPhoneRow({
              name: m.name,
              desc: [m.roads, m.desc].filter(Boolean).join(" • "),
              phone: m.phone || "",
              url: m.url || "",
              urgent: false
            })
          )
          .join("")
      : `<div class="notice">Brak danych o zarządcach dróg dla wybranych gmin.</div>`;
  }

  if (parkingsEl) {
    const parkings = (roadsData?.parkings || []).filter((p) => matchesSelectedJst(p.jst, allowed));
    parkingsEl.innerHTML = parkings.length
      ? parkings
          .map((p) => {
            const safeMap = sanitizeUrl(p.mapUrl || "");
            const jstName = getJstMeta(mapCodeToJst(p.jst)).short;
            return `
              <article class="item-card">
                <div class="item-meta">
                  <span class="badge">${escapeHtml(jstName)}</span>
                  <span class="badge">${p.type === "spp" ? "SPP" : "Parking turystyczny"}</span>
                </div>
                <h4 class="item-title">${escapeHtml(p.name)}</h4>
                ${p.desc ? `<p class="item-summary">${escapeHtml(p.desc)}</p>` : ""}
                ${safeMap ? `<a class="item-link" href="${escapeHtml(safeMap)}" target="_blank" rel="noopener">Google Maps ↗</a>` : ""}
              </article>
            `;
          })
          .join("")
      : `<div class="notice">Brak zapisanych parkingów dla wybranych gmin.</div>`;
  }

  if (currentTab === "roads") {
    ensureRoadsGeoLoaded().then(() => {
      renderRoadsMap();
      setTimeout(() => roadsMap?.invalidateSize(), 80);
    });
  }
}
function renderPhoneRow(item) {
  const tel = sanitizeTel(item.phone);
  const safeUrl = sanitizeUrl(item.url || "");
  return `
    <div class="help-row ${item.urgent ? "urgent" : ""}">
      <div style="flex:1;min-width:0">
        <div class="help-title">${escapeHtml(item.name || "Kontakt")}</div>
        ${item.desc ? `<div class="help-sub">${escapeHtml(item.desc)}</div>` : ""}
        ${safeUrl ? `<a class="item-link" style="margin-top:4px;display:inline-block" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener">Strona / szczegóły ↗</a>` : ""}
      </div>
      ${tel ? `<a class="phone-btn" href="tel:${escapeHtml(tel)}">${escapeHtml(item.phone)}</a>` : ""}
    </div>
  `;
}

function renderHelp() {
  const allowed = getActiveJst();
  const isResident = state.activeView === "resident";
  const scope = document.getElementById("helpScope");
  const commonEl = document.getElementById("helpCommonList");
  const officersCard = document.getElementById("helpResidentOfficersCard");
  const officersEl = document.getElementById("helpOfficersList");

  if (scope) {
    scope.textContent = `Tryb: ${isResident ? "Dla Mieszkańca" : "Dla Turysty"} • Wybrane gminy: ${formatJstList(allowed)}`;
  }

  if (commonEl) {
    const emergency = Array.isArray(servicesData?.emergency) && servicesData.emergency.length
      ? servicesData.emergency
      : DEFAULT_EMERGENCY_CONTACTS;

    const localUnits = [];
    if (servicesData && Array.isArray(servicesData.units)) {
      for (const u of servicesData.units) {
        if (!matchesSelectedJst(u.jst, allowed)) continue;
        if (u.stationName || u.stationPhone) {
          const firstJst = Array.isArray(u.jst) ? u.jst[0] : u.jst;
          localUnits.push({
            name: u.stationName || `Komisariat Policji (${getJstMeta(mapCodeToJst(firstJst)).short})`,
            desc: u.stationAddress || "",
            phone: u.stationPhone || "",
            url: u.url || "",
            urgent: false
          });
        }
      }
    }

    const medical = Array.isArray(servicesData?.medical)
      ? servicesData.medical.filter((m) => matchesSelectedJst(m.jst, allowed))
      : [];

    const extraNote = !servicesData
      ? `<div class="notice">Lokalne komisariaty, szpitale i dyżury aptek zostaną podpięte w pliku <code>docs/data/services.json</code>.</div>`
      : "";

    commonEl.innerHTML = [
      ...emergency.map(renderPhoneRow),
      ...localUnits.map(renderPhoneRow),
      ...medical.map(renderPhoneRow),
      extraNote
    ].join("");
  }

  // Dzielnicowi wyłącznie w trybie Mieszkaniec
  if (officersCard && officersEl) {
    if (!isResident) {
      officersCard.classList.add("hidden");
      officersEl.innerHTML = "";
    } else {
      officersCard.classList.remove("hidden");
      const officers = [];
      let fallbackKppUrl = activeRegion.policeUrl || "https://klodzko.policja.gov.pl/";

      if (servicesData && Array.isArray(servicesData.units)) {
        for (const u of servicesData.units) {
          if (!matchesSelectedJst(u.jst, allowed)) continue;
          if (u.url) fallbackKppUrl = u.url;
          const list = Array.isArray(u.precinctOfficers) ? u.precinctOfficers : [];
          for (const off of list) {
            const hasDirectPhone = Boolean(sanitizeTel(off.phone));
            const fallbackNote = !hasDirectPhone && sanitizeTel(u.stationPhone)
              ? "kontakt przez dyżurnego komisariatu"
              : "";
            officers.push({
              name: off.name || "Dzielnicowy",
              desc: [off.area, fallbackNote, u.verifiedAt ? `Weryfikacja: ${u.verifiedAt}` : ""]
                .filter(Boolean)
                .join(" • "),
              phone: hasDirectPhone ? off.phone : (u.stationPhone || ""),
              url: off.url || u.url || "",
              urgent: false
            });
          }
        }
      }

      if (officers.length) {
        officersEl.innerHTML = officers.map(renderPhoneRow).join("");
      } else if (servicesData) {
        const safeKpp = sanitizeUrl(fallbackKppUrl);
        officersEl.innerHTML = `
          <div class="notice">
            Brak zapisanych dzielnicowych dla wybranych gmin w <code>docs/data/services.json</code>.
            ${safeKpp ? `<div style="margin-top:6px"><a class="item-link" style="margin:0" href="${escapeHtml(safeKpp)}" target="_blank" rel="noopener">Wyszukiwarka dzielnicowych KPP Kłodzko ↗</a></div>` : ""}
          </div>
        `;
      } else {
        officersEl.innerHTML = `<div class="notice">Lista dzielnicowych z KPP w Kłodzku (z datą weryfikacji i numerem awaryjnym komisariatu) zostanie podpięta w pliku <code>docs/data/services.json</code>.</div>`;
      }
    }
  }
}

function renderConfig() {
  const wrap = document.getElementById("configPanel");
  const title = document.getElementById("configTitle");
  const desc = document.getElementById("configDesc");
  if (!wrap) return;

  const isResident = state.activeView === "resident";
  const selected = getActiveJst();
  const allIds = config.jst.map((j) => j.id);

  if (title) title.textContent = isResident ? "Gminy — Dla Mieszkańca" : "Gminy — Dla Turysty";
  if (desc) {
    desc.textContent = isResident
      ? "Wybierz gminy dla aktualności BIP/eSesji, kalendarza, alertów, dróg i pomocy. Ustawienia są oddzielne od trybu Dla Turysty."
      : "Wybierz gminy, które odwiedzasz — dla alertów, katalogu miejsc, dróg i numerów pomocowych. Nie zmienia to ustawień trybu Dla Mieszkańca.";
  }

  const enabledRegions = (regionsRegistry.regions || []).filter((r) => r && r.enabled !== false);
  const regionSelectorHtml = enabledRegions.length > 1
    ? `
      <div style="margin-bottom:12px">
        <label for="regionSelect" style="display:block;font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:4px">Powiat / region</label>
        <select id="regionSelect" style="width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:14px">
          ${enabledRegions.map((r) => `<option value="${escapeHtml(r.id)}" ${r.id === activeRegion.id ? "selected" : ""}>${escapeHtml(r.name)}</option>`).join("")}
        </select>
      </div>
    `
    : "";

  wrap.innerHTML = `
    ${regionSelectorHtml}
    <div class="jst-grid">
      ${config.jst
        .map((j) => {
          const checked = selected.includes(j.id);
          return `
            <label class="jst-option ${checked ? "selected" : ""}">
              <input type="checkbox" data-jst-toggle="${escapeHtml(j.id)}" ${checked ? "checked" : ""} />
              <span>${escapeHtml(j.name)}</span>
            </label>
          `;
        })
        .join("")}
    </div>
    <div class="btn-row">
      <button type="button" id="btnJstAll" class="btn sm secondary">Zaznacz wszystkie</button>
      <button type="button" id="btnJstClear" class="btn sm secondary">Odznacz wszystkie</button>
    </div>
  `;

  wrap.querySelector("#regionSelect")?.addEventListener("change", (e) => {
    switchRegion(e.target.value);
  });

  wrap.querySelectorAll("[data-jst-toggle]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const id = cb.dataset.jstToggle;
      const target = isResident ? state.resident : state.tourist;
      const set = new Set(target.jst);
      cb.checked ? set.add(id) : set.delete(id);
      target.jst = Array.from(set);
      saveState();
      syncViewButtons();
      render();
    });
  });

  wrap.querySelector("#btnJstAll")?.addEventListener("click", () => {
    const target = isResident ? state.resident : state.tourist;
    target.jst = allIds.slice();
    saveState();
    syncViewButtons();
    render();
  });

  wrap.querySelector("#btnJstClear")?.addEventListener("click", () => {
    const target = isResident ? state.resident : state.tourist;
    target.jst = [];
    saveState();
    syncViewButtons();
    render();
  });

  if (isResident && selected.length > 0) {
    const catSection = document.createElement("div");
    catSection.className = "config-cat-section";
    catSection.innerHTML = `
      <details>
        <summary class="config-cat-summary">
          Działy Aktualności dla wybranych gmin (${selected.length})
        </summary>
        <p class="section-sub" style="margin:8px 0 10px">
          Wybierz, które działy mają się wyświetlać w Aktualnościach dla każdej zaznaczonej miejscowości. Domyślnie włączone są wszystkie 5 działów.
        </p>
        <div class="btn-row" style="margin:0 0 10px">
          <button type="button" id="btnCatAllReset" class="btn sm secondary">Włącz wszystkie działy</button>
        </div>
        <div class="config-cat-list">
          ${selected
            .map((jstId) => {
              const jstName = getJstMeta(jstId).name || jstId;
              const enabled = getEnabledCategoriesForJst(jstId);
              return `
                <div class="config-cat-row">
                  <div class="config-cat-jst">${escapeHtml(jstName)}</div>
                  <div class="config-cat-chips">
                    ${NEWS_CATEGORIES.map((c) => {
                      const on = enabled.includes(c.id);
                      return `<button type="button" class="config-cat-chip ${on ? "active" : ""}" data-cfg-jst="${escapeHtml(jstId)}" data-cfg-cat="${escapeHtml(c.id)}" aria-pressed="${on ? "true" : "false"}">${escapeHtml(c.short)}</button>`;
                    }).join("")}
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      </details>
    `;
    wrap.appendChild(catSection);

    catSection.querySelector("#btnCatAllReset")?.addEventListener("click", () => {
      state.resident.categoriesByJst = {};
      saveState();
      render();
    });

    catSection.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cfg-jst][data-cfg-cat]");
      if (!btn) return;
      const jstId = btn.dataset.cfgJst;
      const catId = btn.dataset.cfgCat;
      if (!state.resident.categoriesByJst) state.resident.categoriesByJst = {};
      const current = new Set(getEnabledCategoriesForJst(jstId));
      if (current.has(catId)) {
        current.delete(catId);
      } else {
        current.add(catId);
      }
      if (current.size === ALL_NEWS_CAT_IDS.length) {
        delete state.resident.categoriesByJst[jstId];
      } else {
        state.resident.categoriesByJst[jstId] = Array.from(current);
      }
      saveState();
      btn.classList.toggle("active", current.has(catId));
      btn.setAttribute("aria-pressed", current.has(catId) ? "true" : "false");
      renderNews();
    });
  }

  renderPushConfigSection(wrap);
}

function renderInfoChangelog() {
  const wrap = document.getElementById("infoRoadmapWrap");
  if (!wrap) return;
  if (!changelogData) {
    wrap.innerHTML = "";
    return;
  }

  const blocks = [];
  const latest = changelogData.latest;
  const previous = Array.isArray(changelogData.previous) ? changelogData.previous : [];

  if (latest && Array.isArray(latest.highlights) && latest.highlights.length) {
    const verLabel = latest.version ? `v${latest.version}` : APP_VERSION;
    const prevHtml = previous.length
      ? `
        <details style="margin-top:10px;padding-top:8px;border-top:1px solid var(--border)">
          <summary style="cursor:pointer;font-size:13px;font-weight:600;color:var(--muted)">Poprzednie wersje (${previous.length})</summary>
          <div style="margin-top:8px;display:flex;flex-direction:column;gap:8px">
            ${previous
              .map((p) => `
                <div style="font-size:13px;line-height:1.45">
                  <div><strong>v${escapeHtml(p.version || "")}</strong>${p.date ? ` <span style="color:var(--muted)">(${escapeHtml(p.date)})</span>` : ""}</div>
                  <ul style="margin:4px 0 0;padding-left:18px;color:var(--muted)">
                    ${(p.highlights || []).map((h) => `<li style="margin-bottom:3px">${escapeHtml(h)}</li>`).join("")}
                  </ul>
                </div>
              `)
              .join("")}
          </div>
        </details>
      `
      : "";

    blocks.push(`
      <div class="card" style="margin-bottom:0;border-left:4px solid var(--accent)">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <h3 style="margin:0">Co nowego w wersji ${escapeHtml(verLabel)}</h3>
          ${latest.date ? `<span class="badge">${escapeHtml(latest.date)}</span>` : ""}
        </div>
        <ul style="margin:0;padding-left:18px;font-size:13.5px;line-height:1.5">
          ${latest.highlights.map((h) => `<li style="margin-bottom:5px">${escapeHtml(h)}</li>`).join("")}
        </ul>
        ${prevHtml}
      </div>
    `);
  }

  const done = Array.isArray(changelogData.done) ? changelogData.done : [];
  if (done.length) {
    blocks.push(`
      <div class="card" style="margin-bottom:0">
        <h3 style="margin:0 0 8px">Co już działa</h3>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${done
            .map((item) => `
              <div style="font-size:13.5px;line-height:1.45;padding-top:6px;border-top:1px solid var(--border)">
                <div style="font-weight:700">✓ ${escapeHtml(item.title || "")}</div>
                ${item.desc ? `<div style="color:var(--muted);margin-top:2px">${escapeHtml(item.desc)}</div>` : ""}
              </div>
            `)
            .join("")}
        </div>
      </div>
    `);
  }

  const planned = Array.isArray(changelogData.planned) ? changelogData.planned : [];
  if (planned.length) {
    blocks.push(`
      <div class="card" style="margin-bottom:0">
        <h3 style="margin:0 0 8px">W planach</h3>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${planned
            .map((item) => `
              <div style="font-size:13.5px;line-height:1.45;padding-top:6px;border-top:1px solid var(--border)">
                <div style="font-weight:700">• ${escapeHtml(item.title || "")}</div>
                ${item.desc ? `<div style="color:var(--muted);margin-top:2px">${escapeHtml(item.desc)}</div>` : ""}
              </div>
            `)
            .join("")}
        </div>
      </div>
    `);
  }

  wrap.innerHTML = blocks.join("");
}

function renderInfo() {
  const updEl = document.getElementById("infoLastUpdated");
  if (updEl) updEl.textContent = feedData.updatedAt || "brak danych";
  renderInfoChangelog();
  return;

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
        <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;margin-bottom:0">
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

function render() {
  syncViewButtons();
  renderNews();
  renderCalendar();
  renderTouristAlerts();
  renderTouristPlaces();
  renderRoads();
  renderHelp();
  renderConfig();
  renderInfo();
}

function bindEvents() {
  document.getElementById("viewResident")?.addEventListener("click", () => setView("resident"));
  document.getElementById("viewTourist")?.addEventListener("click", () => setView("tourist"));

  document.getElementById("btnConfig")?.addEventListener("click", () => {
    switchTab(currentTab === "config" ? lastMainTab : "config");
  });
  document.getElementById("btnQuickJst")?.addEventListener("click", () => switchTab("config"));
  document.getElementById("btnCloseConfig")?.addEventListener("click", () => switchTab(lastMainTab));
  document.getElementById("btnInfo")?.addEventListener("click", () => {
    switchTab(currentTab === "info" ? lastMainTab : "info");
  });

  document.getElementById("bottomNav")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-tab]");
    if (!btn) return;
    switchTab(btn.dataset.tab);
  });

  document.querySelector("main")?.addEventListener("click", (e) => {
    if (e.target.closest("[data-open-config]")) {
      switchTab("config");
      return;
    }
    const icsBtn = e.target.closest("[data-ics-key]");
    if (icsBtn) {
      const ev = icsEventMap.get(icsBtn.dataset.icsKey);
      if (ev) addEventToCalendar(ev);
    }
  });

  document.getElementById("btnShareInfo")?.addEventListener("click", shareApp);
  document.getElementById("btnTestAlert")?.addEventListener("click", testLocalAlert);
  document.getElementById("btnExportIcs")?.remove();

  document.getElementById("searchInput")?.addEventListener("input", (e) => {
    searchQuery = e.target.value || "";
    renderNews();
  });

  document.getElementById("newsJstChips")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-jst-filter]");
    if (!chip) return;
    activeNewsJstFilter = chip.dataset.jstFilter || "ALL";
    renderNews();
  });

  document.getElementById("calendarTypeChips")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-cal-filter]");
    if (!chip) return;
    activeCalendarFilter = chip.dataset.calFilter || "ALL";
    renderCalendar();
  });

  document.getElementById("placesCatChips")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-place-cat]");
    if (!chip) return;
    activePlaceCategory = chip.dataset.placeCat || "ALL";
    renderTouristPlaces();
  });

  document.getElementById("roadsLayerChips")?.addEventListener("click", (e) => {
    if (e.target.closest("[data-road-locate]")) {
      toggleUserLocationOnMap();
      return;
    }
    const chip = e.target.closest("[data-road-layer]");
    if (!chip) return;
    const key = chip.dataset.roadLayer;
    activeRoadLayers[key] = !activeRoadLayers[key];
    chip.classList.toggle("active", activeRoadLayers[key]);
    renderRoadsMap();
  });

  document.getElementById("btnTheme")?.addEventListener("click", toggleTheme);

  document.getElementById("btnRefresh")?.addEventListener("click", forceAppUpdate);
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).catch(() => {});
  });
}

/* === POWIADOMIENIA WEB PUSH (#8.5) === */
const PUSH_API_BASE = "https://localwatch-api.suaveg12.workers.dev";
const PUSH_PREFS_KEY = "localwatch_push_prefs_v1";
const PUSH_SYNC_HASH_KEY = "localwatch_push_sync_hash_v1";
const PUSH_SYNC_DEBOUNCE_MS = 20000;
const PUSH_CATEGORIES = [
  { id: "meteo", label: "Pogoda (IMGW)" },
  { id: "hydro", label: "Rzeki (Hydro)" },
  { id: "air", label: "Smog (GIOŚ)" },
  { id: "roads", label: "Drogi (GDDKiA)" },
  { id: "media", label: "Awarie i transport" },
  { id: "mountain", label: "Góry (GOPR)" },
  { id: "sesje", label: "Sesje i komisje" },
  { id: "events", label: "Kultura i sport" }
];
const ALL_PUSH_CAT_IDS = PUSH_CATEGORIES.map((c) => c.id);

let pushPrefs = loadPushPrefs();
let pushSyncTimer = null;
let pushSyncPending = false;
let pushCachedSub = null;
let pushStatusMessage = "";
let lastSyncedPushHash = (() => {
  try { return localStorage.getItem(PUSH_SYNC_HASH_KEY) || ""; } catch { return ""; }
})();

function createDefaultPushPrefs() {
  return {
    jst: null, // null = przy pierwszym włączeniu skopiuje bieżące gminy
    dynamicPreview: true,
    categories: ALL_PUSH_CAT_IDS.slice(),
    quietEnabled: true,
    quietStart: 22,
    quietEnd: 7,
    urgentBypass: true,
    sessionLeadHours: 24
  };
}

function loadPushPrefs() {
  const base = createDefaultPushPrefs();
  try {
    const raw = JSON.parse(localStorage.getItem(PUSH_PREFS_KEY) || "null");
    if (!raw || typeof raw !== "object") return base;
    return {
      jst: Array.isArray(raw.jst) ? uniqueIds(raw.jst) : null,
      dynamicPreview: raw.dynamicPreview !== false,
      categories: Array.isArray(raw.categories)
        ? raw.categories.filter((id) => ALL_PUSH_CAT_IDS.includes(id))
        : base.categories,
      quietEnabled: raw.quietEnabled !== false,
      quietStart: Number.isFinite(Number(raw.quietStart)) ? Number(raw.quietStart) : 22,
      quietEnd: Number.isFinite(Number(raw.quietEnd)) ? Number(raw.quietEnd) : 7,
      urgentBypass: raw.urgentBypass !== false,
      sessionLeadHours: Number.isFinite(Number(raw.sessionLeadHours)) ? Number(raw.sessionLeadHours) : 24
    };
  } catch {
    return base;
  }
}

function savePushPrefs() {
  try {
    localStorage.setItem(PUSH_PREFS_KEY, JSON.stringify(pushPrefs));
  } catch {}
}

function getBasePushJst() {
  return Array.isArray(pushPrefs.jst) ? pushPrefs.jst : getActiveJst();
}

function getEffectivePushJst() {
  const base = getBasePushJst();
  if (!pushPrefs.dynamicPreview) return uniqueIds(base).sort();
  return uniqueIds([...base, ...getActiveJst()]).sort();
}

function getPushEnvName() {
  const host = location.hostname || "";
  return (host.includes("pages.dev") || host === "localhost" || host === "127.0.0.1") ? "dev" : "prod";
}

function isWebPushSupported() {
  return ("serviceWorker" in navigator) && ("PushManager" in window) && ("Notification" in window);
}

function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
  } catch {}
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const out = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) out[i] = rawData.charCodeAt(i);
  return out;
}

function buildPushSyncPayload(sub) {
  const jst = getEffectivePushJst();
  const categories = pushPrefs.categories.slice().sort();
  const payload = {
    subscription: sub.toJSON(),
    env: getPushEnvName(),
    regionId: activeRegion?.id || "klodzki",
    jst,
    categories,
    quietStart: pushPrefs.quietEnabled ? pushPrefs.quietStart : null,
    quietEnd: pushPrefs.quietEnabled ? pushPrefs.quietEnd : null,
    urgentBypass: pushPrefs.urgentBypass,
    sessionLeadHours: pushPrefs.sessionLeadHours
  };
  const hashInput = JSON.stringify({
    e: payload.env,
    r: payload.regionId,
    j: payload.jst,
    c: payload.categories,
    qs: payload.quietStart,
    qe: payload.quietEnd,
    u: payload.urgentBypass,
    sl: payload.sessionLeadHours,
    ep: payload.subscription?.endpoint || ""
  });
  return { payload, hash: hashInput };
}

function saveSyncedHash(hash) {
  lastSyncedPushHash = hash;
  try { localStorage.setItem(PUSH_SYNC_HASH_KEY, hash); } catch {}
}

async function getCurrentPushSubscription() {
  if (!isWebPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    pushCachedSub = sub || null;
    return pushCachedSub;
  } catch {
    return null;
  }
}

async function syncPushSubscriptionToServer(sub, { force = false } = {}) {
  if (!sub) return false;
  const { payload, hash } = buildPushSyncPayload(sub);
  if (!force && hash === lastSyncedPushHash) {
    pushSyncPending = false;
    return true;
  }

  const res = await fetch(`${PUSH_API_BASE}/push/subscribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (res.ok) {
    saveSyncedHash(hash);
    pushSyncPending = false;
  }
  return res.ok;
}

function flushPushSyncBeacon() {
  if (!pushSyncPending || !pushCachedSub) return;
  clearTimeout(pushSyncTimer);
  const { payload, hash } = buildPushSyncPayload(pushCachedSub);
  if (hash === lastSyncedPushHash) {
    pushSyncPending = false;
    return;
  }
  const body = JSON.stringify(payload);
  try {
    if (navigator.sendBeacon) {
      const ok = navigator.sendBeacon(
        `${PUSH_API_BASE}/push/subscribe`,
        new Blob([body], { type: "text/plain" })
      );
      if (ok) {
        saveSyncedHash(hash);
        pushSyncPending = false;
      }
    } else {
      fetch(`${PUSH_API_BASE}/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: true
      }).catch(() => {});
      pushSyncPending = false;
    }
  } catch {}
}

function schedulePushSync(immediate = false) {
  if (!pushCachedSub) return;
  const { hash } = buildPushSyncPayload(pushCachedSub);
  if (hash === lastSyncedPushHash) return;

  pushSyncPending = true;
  clearTimeout(pushSyncTimer);
  pushSyncTimer = setTimeout(async () => {
    try {
      const sub = await getCurrentPushSubscription();
      if (sub) await syncPushSubscriptionToServer(sub);
    } catch {}
  }, immediate ? 400 : PUSH_SYNC_DEBOUNCE_MS);
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushPushSyncBeacon();
});
window.addEventListener("pagehide", flushPushSyncBeacon);

async function enableWebPush() {
  try {
    if (!isWebPushSupported()) {
      pushStatusMessage = "Ta przeglądarka nie obsługuje powiadomień Web Push (na iOS dodaj najpierw aplikację do ekranu głównego).";
      return false;
    }
    const perm = Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();
    if (perm !== "granted") {
      pushStatusMessage = "Brak zgody na powiadomienia w ustawieniach przeglądarki.";
      return false;
    }

    const keyRes = await fetch(`${PUSH_API_BASE}/push/vapid-public-key`);
    if (!keyRes.ok) {
      pushStatusMessage = `Serwer powiadomień zwrócił błąd (${keyRes.status}).`;
      return false;
    }
    const { publicKey } = await keyRes.json();
    if (!publicKey) {
      pushStatusMessage = "Brak klucza publicznego VAPID na serwerze.";
      return false;
    }

    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      reg = await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
    }
    reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Service Worker nie odpowiada (sprawdź sw.js).")), 8000)
      )
    ]);

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });
    }
    pushCachedSub = sub;
    if (!Array.isArray(pushPrefs.jst)) {
      pushPrefs.jst = getActiveJst().slice();
      savePushPrefs();
    }
    requestPersistentStorage();
    const saved = await syncPushSubscriptionToServer(sub, { force: true });
    pushStatusMessage = saved
      ? "Powiadomienia włączone i zsynchronizowane z Twoimi gminami."
      : "Nie udało się zapisać ustawień na serwerze.";
    return saved;
  } catch (err) {
    pushStatusMessage = `Błąd włączania: ${err?.message || err}`;
    return false;
  }
}

async function disableWebPush() {
  try {
    clearTimeout(pushSyncTimer);
    pushSyncPending = false;
    const sub = await getCurrentPushSubscription();
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => {});
      await fetch(`${PUSH_API_BASE}/push/unsubscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint })
      }).catch(() => {});
    }
    pushCachedSub = null;
    saveSyncedHash("");
    pushStatusMessage = "Powiadomienia zostały wyłączone na tym urządzeniu.";
    return true;
  } catch {
    pushStatusMessage = "Nie udało się wyłączyć powiadomień.";
    return false;
  }
}

function buildHourOptionsHtml(selectedHour) {
  return Array.from({ length: 24 }, (_, h) => {
    const label = `${String(h).padStart(2, "0")}:00`;
    return `<option value="${h}" ${Number(selectedHour) === h ? "selected" : ""}>${label}</option>`;
  }).join("");
}

function renderPushConfigSection(parentWrap) {
  if (!parentWrap) return;

  const section = document.createElement("div");
  section.className = "config-cat-section";
  section.style.marginTop = "12px";

  const supported = isWebPushSupported();
  const isSubscribed = Boolean(pushCachedSub);
  const baseJst = getBasePushJst();
  const effectiveJst = getEffectivePushJst();

  section.innerHTML = `
    <details ${isSubscribed || pushStatusMessage ? "open" : ""}>
      <summary class="config-cat-summary">
        Powiadomienia na telefon (Web Push) — ${isSubscribed ? "włączone" : "wyłączone"}
      </summary>
      <div style="margin-top:10px;display:flex;flex-direction:column;gap:10px">
        <p class="section-sub" style="margin:0">
          <strong>Stałe gminy Push:</strong> ${escapeHtml(formatJstList(baseJst))}<br/>
          <strong>Aktywny zakres:</strong> ${escapeHtml(formatJstList(effectiveJst))}
          ${!supported ? "<br/><strong>Uwaga:</strong> przeglądarka nie obsługuje Web Push (na iPhone/iPad otwórz aplikację z ekranu głównego)." : ""}
        </p>

        <div class="btn-row" style="margin:0;align-items:center">
          <button type="button" id="btnToggleWebPush" class="btn sm ${isSubscribed ? "" : "secondary"}" ${!supported ? "disabled" : ""}>
            ${isSubscribed ? "✓ Powiadomienia włączone" : "Włącz powiadomienia"}
          </button>
          <button type="button" id="btnPinPushJst" class="btn sm secondary">
            Zapisz bieżące gminy jako stałe
          </button>
          <span id="pushStatusText" style="font-size:12.5px;color:var(--muted)">
            ${escapeHtml(pushStatusMessage || (isSubscribed ? "Aktywne na tym urządzeniu" : "Nieaktywne"))}
          </span>
        </div>

        <label style="display:flex;align-items:flex-start;gap:8px;font-size:13px;cursor:pointer">
          <input type="checkbox" id="cbPushDynamicPreview" ${pushPrefs.dynamicPreview ? "checked" : ""} style="margin-top:2px" />
          <span><strong>Dynamiczny podgląd:</strong> tymczasowo dodawaj oglądane gminy do alertów bez nadpisywania stałych preferencji</span>
        </label>

        <div>
          <div style="font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:6px">
            Kategorie powiadomień
          </div>
          <div class="config-cat-chips" id="pushCatChips">
            ${PUSH_CATEGORIES.map((c) => {
              const on = pushPrefs.categories.includes(c.id);
              return `<button type="button" class="config-cat-chip ${on ? "active" : ""}" data-push-cat="${escapeHtml(c.id)}" aria-pressed="${on ? "true" : "false"}">${escapeHtml(c.label)}</button>`;
            }).join("")}
          </div>
        </div>

        <div style="padding-top:8px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:8px">
          <label style="display:flex;align-items:center;gap:8px;font-size:13.5px;cursor:pointer">
            <input type="checkbox" id="cbPushQuiet" ${pushPrefs.quietEnabled ? "checked" : ""} />
            <span><strong>Cisza nocna</strong></span>
          </label>
          <div id="pushQuietControls" style="display:${pushPrefs.quietEnabled ? "flex" : "none"};align-items:center;gap:8px;flex-wrap:wrap;font-size:13px">
            <span>Od:</span>
            <select id="selPushQuietStart" style="padding:4px 8px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text)">
              ${buildHourOptionsHtml(pushPrefs.quietStart)}
            </select>
            <span>Do:</span>
            <select id="selPushQuietEnd" style="padding:4px 8px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text)">
              ${buildHourOptionsHtml(pushPrefs.quietEnd)}
            </select>
          </div>
          <label style="display:${pushPrefs.quietEnabled ? "flex" : "none"};align-items:center;gap:8px;font-size:13px;cursor:pointer" id="lblPushUrgentBypass">
            <input type="checkbox" id="cbPushUrgentBypass" ${pushPrefs.urgentBypass ? "checked" : ""} />
            <span>Przebijaj ciszę nocną dla pilnych alertów (IMGW / rzeki / awarie)</span>
          </label>
        </div>

        <div style="padding-top:8px;border-top:1px solid var(--border);display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px">
          <label for="selPushSessionLead"><strong>Przypomnienie przed sesją:</strong></label>
          <select id="selPushSessionLead" style="padding:4px 8px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text)">
            ${[6, 12, 24, 48].map((h) => `<option value="${h}" ${Number(pushPrefs.sessionLeadHours) === h ? "selected" : ""}>${h} godz. wcześniej</option>`).join("")}
          </select>
        </div>

        <details style="padding-top:8px;border-top:1px solid var(--border);font-size:12.5px;color:var(--muted)">
          <summary style="cursor:pointer;font-weight:600;color:var(--text)">Powiadomienia nie przychodzą na Androidzie? (Pomoc)</summary>
          <ul style="margin:6px 0 0;padding-left:18px;line-height:1.5">
            <li>Zainstaluj aplikację na ekranie głównym (przycisk w menu przeglądarki).</li>
            <li>W <strong>Ustawieniach telefonu → Aplikacje → Chrome / LocalWatch → Bateria</strong> wybierz <strong>Bez ograniczeń</strong>.</li>
            <li>Upewnij się, że powiadomienia dla strony nie są wyciszone w ustawieniach systemowych i trybie <em>Nie przeszkadzać</em>.</li>
          </ul>
        </details>
      </div>
    </details>
  `;

  parentWrap.appendChild(section);

  const statusEl = section.querySelector("#pushStatusText");

  const persistAndSync = async () => {
    savePushPrefs();
    if (pushCachedSub) {
      if (statusEl) statusEl.textContent = "Zapisuję ustawienia…";
      const ok = await syncPushSubscriptionToServer(pushCachedSub).catch(() => false);
      pushStatusMessage = ok ? "Zapisano ustawienia powiadomień." : "Błąd zapisu na serwerze.";
      if (statusEl) statusEl.textContent = pushStatusMessage;
    }
  };

  section.querySelector("#btnToggleWebPush")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    if (statusEl) statusEl.textContent = pushCachedSub ? "Wyłączanie…" : "Włączanie…";
    if (pushCachedSub) {
      await disableWebPush();
    } else {
      await enableWebPush();
    }
    renderConfig();
  });

  section.querySelector("#btnPinPushJst")?.addEventListener("click", async () => {
    pushPrefs.jst = getActiveJst().slice();
    await persistAndSync();
    renderConfig();
  });

  section.querySelector("#cbPushDynamicPreview")?.addEventListener("change", async (e) => {
    pushPrefs.dynamicPreview = e.target.checked;
    await persistAndSync();
    renderConfig();
  });

  section.querySelector("#pushCatChips")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-push-cat]");
    if (!btn) return;
    const catId = btn.dataset.pushCat;
    const set = new Set(pushPrefs.categories);
    if (set.has(catId)) set.delete(catId);
    else set.add(catId);
    pushPrefs.categories = Array.from(set);
    btn.classList.toggle("active", set.has(catId));
    btn.setAttribute("aria-pressed", set.has(catId) ? "true" : "false");
    persistAndSync();
  });

  section.querySelector("#cbPushQuiet")?.addEventListener("change", (e) => {
    pushPrefs.quietEnabled = e.target.checked;
    const ctrls = section.querySelector("#pushQuietControls");
    const bypass = section.querySelector("#lblPushUrgentBypass");
    if (ctrls) ctrls.style.display = pushPrefs.quietEnabled ? "flex" : "none";
    if (bypass) bypass.style.display = pushPrefs.quietEnabled ? "flex" : "none";
    persistAndSync();
  });

  section.querySelector("#selPushQuietStart")?.addEventListener("change", (e) => {
    pushPrefs.quietStart = Number(e.target.value);
    persistAndSync();
  });

  section.querySelector("#selPushQuietEnd")?.addEventListener("change", (e) => {
    pushPrefs.quietEnd = Number(e.target.value);
    persistAndSync();
  });

  section.querySelector("#cbPushUrgentBypass")?.addEventListener("change", (e) => {
    pushPrefs.urgentBypass = e.target.checked;
    persistAndSync();
  });

  section.querySelector("#selPushSessionLead")?.addEventListener("change", (e) => {
    pushPrefs.sessionLeadHours = Number(e.target.value);
    persistAndSync();
  });
}

// Odczytaj stan subskrypcji przy starcie aplikacji
getCurrentPushSubscription().then((sub) => {
  if (sub) {
    requestPersistentStorage();
    if (currentTab === "config") renderConfig();
  }
});


(async function init() {
  let savedTheme = "light";
  try { savedTheme = localStorage.getItem(THEME_KEY) || localStorage.getItem(LEGACY_THEME_KEY) || "light"; } catch {}
  applyTheme(savedTheme);
  bindEvents();
  registerServiceWorker();

  switchTab(currentTab);
  render();
  setStatus(`Gotowe (${APP_VERSION})`);

  await loadConfig();
  await Promise.allSettled([loadFeed(), loadOptionalDatasets()]);
  if (feedData.updatedAt) setStatus(`Aktualizacja: ${feedData.updatedAt}`);
  render();
})();

/* === TELEMETRIA PRYWATNOŚCIOWA (#8.4) === */
(function initLocalWatchTelemetry() {
  const API_COLLECT = "https://localwatch-api.suaveg12.workers.dev/collect";
  const host = location.hostname || "";
  const isDev = host.includes("pages.dev") || host === "localhost" || host === "127.0.0.1";
  const envName = isDev ? "dev" : "prod";

  // Oznaczenie TEST na środowisku dev
  if (isDev) {
    const badge = document.querySelector(".beta-badge, .badge");
    if (badge) {
      badge.textContent = "TEST";
      badge.style.background = "#d97706";
      badge.style.color = "#fff";
    }
  }

  // Anonimowy losowy identyfikator urządzenia w localStorage (bez cookies i danych osobowych)
  let cid = "";
  try {
    cid = localStorage.getItem("lw_cid_v1") || "";
    if (!cid) {
      cid = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
      localStorage.setItem("lw_cid_v1", cid);
    }
  } catch {
    cid = "anon-" + Math.random().toString(36).slice(2, 10);
  }

  const queue = [];

  function getAppVersion() {
    return (window.APP_META && window.APP_META.version) || document.querySelector(".version-badge")?.textContent?.trim() || "";
  }

  function getPrefs() {
    try {
      return JSON.parse(localStorage.getItem("localwatch_prefs_v1") || "{}") || {};
    } catch {
      return {};
    }
  }

  function getViewMode() {
    const prefs = getPrefs();
    return prefs.activeView === "tourist" ? "tourist" : "resident";
  }

  function getActiveJst() {
    const prefs = getPrefs();
    const mode = getViewMode();
    const arr = prefs?.[mode]?.jst;
    return Array.isArray(arr) ? arr.join(",") : "";
  }

  function lwTrack(eventName, extra = {}) {
    try {
      queue.push({
        ts: Date.now(),
        e: eventName,
        vm: extra.vm || getViewMode(),
        tab: extra.tab || null,
        jst: extra.jst !== undefined ? extra.jst : getActiveJst(),
        meta: extra.meta || null
      });
      if (queue.length >= 10) flush();
    } catch {}
  }

  function flush() {
    if (!queue.length) return;
    const payload = JSON.stringify({
      env: envName,
      cid,
      v: getAppVersion(),
      events: queue.splice(0, 50)
    });
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon(API_COLLECT, new Blob([payload], { type: "text/plain" }));
      } else {
        fetch(API_COLLECT, { method: "POST", body: payload, keepalive: true }).catch(() => {});
      }
    } catch {}
  }

  window.lwTrack = lwTrack;

  // Zdarzenie startowe
  lwTrack("app_open");

  // Automatyczne łapanie kliknięć w dolne zakładki i przełącznik trybu
  document.addEventListener("click", (ev) => {
    const tabBtn = ev.target.closest("[data-tab]");
    if (tabBtn) lwTrack("tab_view", { tab: tabBtn.dataset.tab });

    const modeBtn = ev.target.closest("[data-mode]");
    if (modeBtn) lwTrack("mode_change", { vm: modeBtn.dataset.mode });
  });

  window.addEventListener("appinstalled", () => {
    lwTrack("pwa_install");
    flush();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", flush);
})();
