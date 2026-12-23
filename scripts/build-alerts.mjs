import fs from "node:fs/promises";
import path from "node:path";

const OUT_FILE = path.resolve("docs/data/alerts.json");
const MANUAL_FILE = path.resolve("docs/data/alerts-manual.json");

const KLODZKO_TERYT = "0208";
const HYDRO_STATIONS = [
  "KŁODZKO",
  "BYSTRZYCA KŁODZKA",
  "MIĘDZYLESIE",
  "LĄDEK-ZDRÓJ",
  "ŻELAZNO",
  "POLANICA-ZDRÓJ",
  "SZALEJÓW DOLNY",
  "GORZUCHÓW",
  "TŁUMACZÓW"
];

const QUICK_LINKS = [
  { code: "IMGW", name: "IMGW-PIB — ostrzeżenia", category: "meteo", url: "https://meteo.imgw.pl/" },
  { code: "GIOS", name: "GIOŚ — jakość powietrza", category: "air", url: "https://powietrze.gios.gov.pl/" },
  { code: "GDDKIA", name: "GDDKiA — drogi krajowe (DK8, DK33, DK46)", category: "roads", url: "https://drogi.gddkia.gov.pl/informacje-drogowe/lista-utrudnien" },
  { code: "GOPR", name: "Grupa Sudecka GOPR — warunki", category: "mountain", url: "https://sudety.gopr.pl/" },
  { code: "PNGS", name: "Park Narodowy Gór Stołowych", category: "mountain", url: "https://pngs.gov.pl/komunikat-turystyczny" },
  { code: "TAURON", name: "Tauron Dystrybucja — wyłączenia", category: "media", url: "https://www.tauron-dystrybucja.pl/wylaczenia" },
  { code: "ZWIK", name: "ZWiK Nowa Ruda — awarie", category: "media", url: "https://zwiknowaruda.pl/" },
  { code: "WZK", name: "Wodociągi Kłodzkie — awarie", category: "media", url: "https://wodociagi-klodzkie.pl/category/awarie/" },
  { code: "KD", name: "Koleje Dolnośląskie — stan linii", category: "transport", url: "https://kolejedolnoslaskie.pl/stan-linii/" },
  { code: "PKS", name: "PKS Kłodzko — komunikaty", category: "transport", url: "https://pks-klodzko.pl/" }
];

const PL_MONTHS = {
  stycznia: 1, styczen: 1,
  lutego: 2, luty: 2,
  marca: 3, marzec: 3,
  kwietnia: 4, kwiecien: 4,
  maja: 5, maj: 5,
  czerwca: 6, czerwiec: 6,
  lipca: 7, lipiec: 7,
  sierpnia: 8, sierpien: 8,
  wrzesnia: 9, wrzesien: 9,
  pazdziernika: 10, pazdziernik: 10,
  listopada: 11, listopad: 11,
  grudnia: 12, grudzien: 12
};

const KLODZKO_PLACES_RE =
  /(kłodzk|now[aąeiy]\s+rud|radk[oó]w|bystrzyc[aąey]\s+kłodzk|kudow|dusznik|polanic|lądk|lądek|stroni[ae]\s+śl|międzyles|szczytn|lewin\s+kłodzk|ścinawk|ludwikowic|jug[oó]w|bożk[oó]w|domaszk[oó]w|gorzan[oó]w|żelazn|bierkowic|krosnowic|wojciechowic|szalej[oó]w|bobosz[oó]w|karł[oó]w|zieleniec|sokol[ec]|pasterk)/i;

// --- Narzędzia HTTP i parsowania ---

async function fetchRaw(url, { timeoutMs = 14000, retries = 1, accept = "*/*", headers = {} } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        redirect: "follow",
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          "Accept": accept,
          "Accept-Language": "pl-PL,pl;q=0.9,en;q=0.5",
          ...headers
        }
      });
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.status = res.status;
        err.noRetry = res.status >= 400 && res.status < 500;
        throw err;
      }
      const text = await res.text();
      return { ok: true, status: res.status, url: res.url, text };
    } catch (err) {
      const cause = err.cause?.code || err.cause?.message || "";
      const detail = cause ? `${err.message} (${cause})` : err.message;
      if (!err.noRetry && attempt < retries) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      return { ok: false, status: err.status || 0, error: detail, text: "" };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, status: 0, error: "unknown", text: "" };
}

async function fetchJson(url, timeoutMs = 15000, retries = 1) {
  const res = await fetchRaw(url, {
    timeoutMs,
    retries,
    accept: "application/ld+json, application/json;q=0.9, */*;q=0.8"
  });
  if (!res.ok) {
    console.warn(`[ALERTS][WARN] ${url}: ${res.error}`);
    return null;
  }
  try {
    return JSON.parse(res.text);
  } catch (err) {
    console.warn(`[ALERTS][WARN] ${url}: niepoprawny JSON (${err.message})`);
    return null;
  }
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;|&#039;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&ndash;|&#8211;/gi, "–")
    .replace(/&mdash;|&#8212;/gi, "—")
    .replace(/&bdquo;|&#8222;/gi, "„")
    .replace(/&rdquo;|&#8221;/gi, "”")
    .replace(/&hellip;|&#8230;/gi, "…")
    .replace(/&#(\d+);/g, (_, n) => {
      const cp = Number(n);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const cp = parseInt(h, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    });
}

function stripTagsToLines(html) {
  const cleaned = String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/article|\/section)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeHtml(cleaned)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function cleanText(html) {
  return stripTagsToLines(html).join(" ").replace(/\s+/g, " ").trim();
}

function slugId(prefix, raw) {
  const norm = String(raw || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${prefix}-${norm || Date.now().toString(36)}`;
}

function toIsoSafe(val, fallbackHours = 12) {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString();
  }
  if (val) {
    const normalized = String(val).trim().replace(" ", "T");
    const d = new Date(normalized);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date(Date.now() + fallbackHours * 3600 * 1000).toISOString();
}

function parsePlDate(text) {
  const s = String(text || "").trim();
  if (!s) return null;

  const mDmy = s.match(/(\d{1,2})\.(\d{1,2})\.(20\d{2})(?:[\s,]*(?:godz\.?\s*)?(\d{1,2}):(\d{2}))?/i);
  if (mDmy) {
    const d = new Date(
      Number(mDmy[3]),
      Number(mDmy[2]) - 1,
      Number(mDmy[1]),
      mDmy[4] ? Number(mDmy[4]) : 12,
      mDmy[5] ? Number(mDmy[5]) : 0
    );
    if (!Number.isNaN(d.getTime())) return d;
  }

  const mYmd = s.match(/(20\d{2})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2}))?/);
  if (mYmd) {
    const d = new Date(
      Number(mYmd[1]),
      Number(mYmd[2]) - 1,
      Number(mYmd[3]),
      mYmd[4] ? Number(mYmd[4]) : 12,
      mYmd[5] ? Number(mYmd[5]) : 0
    );
    if (!Number.isNaN(d.getTime())) return d;
  }

  const norm = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const mWord = norm.match(/(\d{1,2})\s+([a-z]+)[,\s]+(20\d{2})/);
  if (mWord && PL_MONTHS[mWord[2]]) {
    const d = new Date(Number(mWord[3]), PL_MONTHS[mWord[2]] - 1, Number(mWord[1]), 12, 0);
    if (!Number.isNaN(d.getTime())) return d;
  }

  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isWithinDays(dateObj, maxDays) {
  if (!dateObj) return false;
  const diffMs = Date.now() - dateObj.getTime();
  return diffMs <= maxDays * 24 * 3600 * 1000 && diffMs >= -30 * 24 * 3600 * 1000;
}

function parseRssItems(xml) {
  const items = [];
  const matches = String(xml || "").matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  for (const m of matches) {
    const block = m[1];
    const getTag = (tag) => {
      const mm = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
      return mm ? cleanText(mm[1]) : "";
    };
    const title = getTag("title");
    const link = getTag("link");
    const pubDate = getTag("pubDate") || getTag("dc:date");
    const desc = getTag("description");
    if (title) items.push({ title, link, pubDate, desc });
  }
  return items;
}

function mapKlodzkoScope(text, fallback = ["ALL"]) {
  const t = String(text || "").toLowerCase();
  const hits = new Set();
  if (/now[aąeiy]\s+rud|słupiec|drogosław|ludwikowic|jug[oó]w|bożk[oó]w|świerk|bartnic|sokolec/.test(t)) {
    hits.add("MNR");
    hits.add("GNR");
  }
  if (/kłodzk|żelazn|krosnowic|bierkowic|wojciechowic|gorzuch[oó]w|szalej[oó]w/.test(t)) {
    hits.add("MKL");
    hits.add("GKL");
  }
  if (/radk[oó]w|ścinawk|karł[oó]w|pasterk|wambierzyc|tłumacz[oó]w/.test(t)) hits.add("RAD");
  if (/kudow/.test(t)) hits.add("KUD");
  if (/polanic/.test(t)) hits.add("POL");
  if (/dusznik|zieleniec/.test(t)) hits.add("DUS");
  if (/bystrzyc|gorzan[oó]w|długopol|spalon/.test(t)) hits.add("BYS");
  if (/lądk|lądek/.test(t)) hits.add("LAD");
  if (/stroni[ae]\s+śl|sienn|bielic/.test(t)) hits.add("STR");
  if (/szczytn|bator[oó]w/.test(t)) hits.add("SZC");
  if (/międzyles|domaszk[oó]w|bobosz[oó]w/.test(t)) hits.add("MIE");
  if (/lewin\s+kłodzk|kulin/.test(t)) hits.add("LEN");
  return hits.size ? Array.from(hits) : fallback;
}

function extractList(data, keys = []) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  for (const k of keys) {
    if (Array.isArray(data[k])) return data[k];
  }
  return Object.values(data).find((v) => Array.isArray(v)) || [];
}

function mapImgwSeverity(stopien) {
  const lvl = Number(stopien) || 1;
  if (lvl >= 3) return "danger";
  if (lvl >= 1) return "warn";
  return "info";
}

// --- 1. IMGW-PIB (Meteo + Hydro) ---

async function fetchImgwMeteo() {
  const data = await fetchJson("https://danepubliczne.imgw.pl/api/data/warningsmeteo");
  if (!Array.isArray(data)) return [];

  return data
    .filter((w) => Array.isArray(w.teryt) && w.teryt.some((t) => String(t).startsWith(KLODZKO_TERYT)))
    .map((w) => ({
      id: `imgw-meteo-${w.id || `${w.nazwa_zdarzenia}-${w.obowiazuje_od}`}`,
      category: "meteo",
      severity: mapImgwSeverity(w.stopien),
      scope: ["ALL"],
      audience: ["resident", "tourist"],
      title: `IMGW: ${w.nazwa_zdarzenia || "Ostrzeżenie meteo"} (st. ${w.stopien || "?"})`,
      summary: (w.tresc || w.komentarz || "").trim().slice(0, 260),
      source: "IMGW-PIB",
      url: "https://meteo.imgw.pl/",
      publishedAt: toIsoSafe(w.opublikowano || w.obowiazuje_od, 0),
      expiresAt: toIsoSafe(w.obowiazuje_do, 12)
    }));
}

async function fetchImgwHydroWarnings() {
  const data = await fetchJson("https://danepubliczne.imgw.pl/api/data/warningshydro");
  if (!Array.isArray(data)) return [];

  return data
    .filter((w) => {
      const obszar = JSON.stringify(w.obszary || w.obszar || "").toLowerCase();
      return obszar.includes("kłodzk") || obszar.includes("nysa kłodzka") || obszar.includes("ścinawka");
    })
    .map((w) => ({
      id: `imgw-hydro-${w.numer || w.data_od || Math.random().toString(36).slice(2)}`,
      category: "hydro",
      severity: mapImgwSeverity(w.stopien),
      scope: ["ALL"],
      audience: ["resident", "tourist"],
      title: `IMGW Hydro: ${w.zdarzenie || "Ostrzeżenie hydrologiczne"} (st. ${w.stopien || "?"})`,
      summary: (w.przebieg || w.komentarz || "").trim().slice(0, 260),
      source: "IMGW-PIB Hydro",
      url: "https://hydro.imgw.pl/",
      publishedAt: toIsoSafe(w.data_wydania || w.data_od, 0),
      expiresAt: toIsoSafe(w.data_do, 12)
    }));
}

async function fetchImgwHydroStations() {
  const data = await fetchJson("https://danepubliczne.imgw.pl/api/data/hydro");
  if (!Array.isArray(data)) return [];

  return data
    .filter((s) => HYDRO_STATIONS.includes(String(s.stacja || "").toUpperCase()))
    .map((s) => ({
      id: s.id_stacji,
      station: s.stacja,
      river: s.rzeka,
      waterLevelCm: s.stan_wody ? Number(s.stan_wody) : null,
      measuredAt: s.stan_wody_data_pomiaru || null
    }));
}

// --- 2. GIOŚ (wszystkie stacje Powiatu Kłodzkiego) ---

async function fetchGiosAir() {
  const endpoints = [
    { name: "v1", base: "https://api.gios.gov.pl/pjp-api/v1/rest" },
    { name: "legacy", base: "https://api.gios.gov.pl/pjp-api/rest" }
  ];

  let active = null;
  let stations = [];

  for (const ep of endpoints) {
    const url = ep.name === "v1"
      ? `${ep.base}/station/findAll?size=500&page=0`
      : `${ep.base}/station/findAll`;
    const raw = await fetchJson(url);
    const list = extractList(raw, ["Lista stacji pomiarowych"]);
    if (list.length > 0) {
      active = ep;
      stations = list;
      break;
    }
  }

  if (!active || stations.length === 0) return { air: [], alerts: [] };

  const normalized = stations
    .map((s) => ({
      id: s.id ?? s["Identyfikator stacji"],
      name: String(s.stationName ?? s["Nazwa stacji"] ?? "").trim(),
      city: String(s.city?.name ?? s["Nazwa miasta"] ?? "").trim(),
      district: String(s.city?.commune?.districtName ?? s["Powiat"] ?? "").trim()
    }))
    .filter((s) => s.id != null);

  const matches = normalized
    .filter((s) =>
      /kłodzk/i.test(s.district) ||
      /kłodzko|nowa ruda|kudowa|polanica|bystrzyc|lądek|stronie|szczytn|międzyles|dusznik|lewin|radk/i.test(
        `${s.name} ${s.city}`
      )
    )
    .sort((a, b) => a.name.localeCompare(b.name, "pl"));

  const isV1 = active.name === "v1";
  const airStations = [];
  const alerts = [];

  for (const st of matches) {
    const [idxRaw, sensorsRaw] = await Promise.all([
      fetchJson(`${active.base}/aqindex/getIndex/${st.id}`),
      fetchJson(
        isV1
          ? `${active.base}/station/sensors/${st.id}?size=50`
          : `${active.base}/station/sensors/${st.id}`
      )
    ]);

    const idx = idxRaw?.AqIndex || idxRaw || {};
    let pm10 = null;
    let pm25 = null;
    let measuredAt = idx?.stCalcDate ?? idx["Data wykonania obliczeń"] ?? null;

    const sensors = extractList(sensorsRaw, ["Lista stanowisk pomiarowych dla podanej stacji"]);

    for (const code of ["PM10", "PM2.5"]) {
      const sensor = sensors.find((x) => {
        const pCode = String(
          x.param?.paramCode ?? x["Wskaźnik - kod"] ?? x["Kod wskaźnika"] ?? x["Wskaźnik"] ?? ""
        ).trim();
        return code === "PM10" ? /^PM10$/i.test(pCode) : /^PM2[.,]5$/i.test(pCode);
      });
      const sensorId = sensor ? (sensor.id ?? sensor["Identyfikator stanowiska"]) : null;
      if (sensorId == null) continue;

      const d = await fetchJson(
        isV1
          ? `${active.base}/data/getData/${sensorId}?size=50`
          : `${active.base}/data/getData/${sensorId}`
      );
      const values = extractList(d, ["Lista danych pomiarowych"]);
      const latest = values.find((v) => {
        const val = v.value ?? v["Wartość"];
        return val !== null && val !== undefined && !Number.isNaN(Number(val));
      });
      if (latest) {
        const num = Number(latest.value ?? latest["Wartość"]);
        const date = latest.date ?? latest["Data"] ?? null;
        if (code === "PM10") pm10 = Math.round(num);
        if (code === "PM2.5") pm25 = Math.round(num);
        measuredAt = measuredAt || date;
      }
    }

    const indexName = idx?.stIndexLevel?.indexLevelName ?? idx["Nazwa kategorii indeksu"] ?? null;
    const scope = mapKlodzkoScope(`${st.city} ${st.name}`);

    airStations.push({
      id: st.id,
      station: st.name || st.city || "Powiat Kłodzki",
      city: st.city || null,
      scope,
      pm10,
      pm25,
      index: indexName,
      measuredAt,
      sourceUrl: "https://powietrze.gios.gov.pl/"
    });

    console.log(
      `[ALERTS][INFO] GIOS (${active.name}): ${st.name} (id=${st.id}, scope=${scope.join("/")}), PM10=${pm10 ?? "-"}, PM2.5=${pm25 ?? "-"}, indeks=${indexName ?? "-"}`
    );

    const isHighPm10 = pm10 !== null && pm10 >= 80;
    const isHighPm25 = pm25 !== null && pm25 >= 55;
    if (isHighPm10 || isHighPm25) {
      const isDanger = (pm10 !== null && pm10 >= 150) || (pm25 !== null && pm25 >= 110);
      const parts = [];
      if (pm10 !== null) parts.push(`PM10: ${pm10} µg/m³`);
      if (pm25 !== null) parts.push(`PM2.5: ${pm25} µg/m³`);

      alerts.push({
        id: `gios-air-${st.id}-${String(measuredAt || "").slice(0, 13)}`,
        category: "air",
        severity: isDanger ? "danger" : "warn",
        scope,
        audience: ["resident", "tourist"],
        title: `Jakość powietrza (${st.city || st.name}): ${indexName || "podwyższony pył"}`,
        summary: `${parts.join(", ")}.`,
        source: "GIOŚ",
        url: "https://powietrze.gios.gov.pl/",
        publishedAt: toIsoSafe(measuredAt, 0),
        expiresAt: toIsoSafe(null, 3)
      });
    }
  }

  return { air: airStations, alerts };
}

// --- 3. Grupa Sudecka GOPR (warunki w górach) ---

async function fetchGoprSudety() {
  const url = "https://sudety.gopr.pl/";
  const res = await fetchRaw(url);
  if (!res.ok) {
    console.warn(`[ALERTS][WARN] GOPR (${url}): ${res.error}`);
    return [];
  }

  const text = cleanText(res.text);
  const stations = ["Karłów", "Sokolec", "Zieleniec"];
  const found = [];

  for (const name of stations) {
    const re = new RegExp(
      `${name}\\s*(\\d{2}\\.\\d{2}\\.20\\d{2},\\s*\\d{2}:\\d{2})?[\\s\\S]{0,420}`,
      "i"
    );
    const m = text.match(re);
    if (!m) continue;
    const chunk = m[0];
    const temp = chunk.match(/Temperatura:\s*(-?\d+(?:[.,]\d+)?\s*°C)/i)?.[1] || null;
    const vis = chunk.match(/Widzialność\s*\*?:\s*([^\n.]{2,28}?)(?=\s+(?:Prędkość|Kierunek|Zachmurzenie|Opady|Zjawiska|Warunki|$))/i)?.[1]?.trim() || null;
    const trail = chunk.match(/Warunki turystyczne\s*\*?:\s*([^\n.]{3,45}?)(?=\s+(?:Uwagi|Warunki|Zieleniec|Karłów|Sokolec|Zagrożenie|$))/i)?.[1]?.trim() || null;
    const phen = chunk.match(/Zjawiska\s*\*?:\s*([^\n.]{2,30}?)(?=\s+(?:Warunki|Uwagi|Zieleniec|Karłów|Sokolec|$))/i)?.[1]?.trim() || null;
    const snow = chunk.match(/Pokrywa na stoku:\s*(\d+\s*cm)/i)?.[1] || null;
    const dateStr = m[1] || null;

    if (temp || trail || vis) {
      found.push({ name, dateStr, temp, vis, trail, phen, snow });
    }
  }

  console.log(
    `[ALERTS][INFO] GOPR: stacje=${found.length} (${found.map((s) => `${s.name}:${s.temp || "?"}`).join(", ") || "brak"})`
  );

  if (!found.length) {
    const links = Array.from(
      res.text.matchAll(/(?:href|src)=["']([^"']*(?:warunk|pogod|komunikat|meteo|stacj|lawin)[^"']*)["']/gi)
    ).map((m) => m[1]).slice(0, 6);
    const sample = text.match(/.{0,40}(?:warunki|karłów|zieleniec|sokolec|pogoda).{0,140}/i)?.[0] || text.slice(0, 180);
    console.log(`[ALERTS][DIAG] GOPR: len=${res.text.length}, links=[${links.join(", ")}], sample="${sample}"`);
    return [];
  }

  const summaryParts = found.map((s) => {
    const bits = [s.temp, s.phen, s.trail, s.snow ? `śnieg ${s.snow}` : null].filter(Boolean);
    return `${s.name}: ${bits.join(", ")}`;
  });

  const combined = summaryParts.join(" | ");
  const isWarning = /(śliski|oblodz|trudn|mgł|burz|zła|bardzo słaba|zawieja|gołoledź|silny wiatr)/i.test(
    `${combined} ${found.map((s) => s.vis || "").join(" ")}`
  );

  const measuredDate = parsePlDate(found.find((s) => s.dateStr)?.dateStr || "");

  return [
    {
      id: slugId("gopr-sudety", new Date().toISOString().slice(0, 10)),
      category: "mountain",
      severity: isWarning ? "warn" : "info",
      scope: ["ALL"],
      audience: ["resident", "tourist"],
      title: isWarning
        ? "GOPR Sudety: utrudnione warunki na szlakach"
        : "GOPR Sudety: aktualne warunki w górach",
      summary: combined.slice(0, 260),
      source: "Grupa Sudecka GOPR",
      url,
      publishedAt: toIsoSafe(measuredDate, 0),
      expiresAt: toIsoSafe(null, 12)
    }
  ];
}

// --- 4. Park Narodowy Gór Stołowych (PNGS) ---

async function fetchPngsNotices() {
  const url = "https://pngs.gov.pl/komunikat-turystyczny";
  const res = await fetchRaw(url);
  if (!res.ok) {
    console.warn(`[ALERTS][WARN] PNGS (${url}): ${res.error}`);
    return [];
  }

  const lines = stripTagsToLines(res.text);
  const startIdx = lines.findIndex((l) => /komunikat turystyczny/i.test(l));
  const slice = startIdx >= 0 ? lines.slice(startIdx, startIdx + 35) : lines.slice(0, 35);

  const dateLine = slice.find((l) => parsePlDate(l));
  const pubDate = parsePlDate(dateLine || "");

  const highlights = slice.filter((l) =>
    l.length >= 18 &&
    l.length <= 220 &&
    /(zamknięt|szlak|szczeliniec|błędne skały|parking|sezon|wariant zimowy|obejście|ostrzeż)/i.test(l) &&
    !/komunikaty turystyczne dla turystów/i.test(l)
  );

  console.log(`[ALERTS][INFO] PNGS: trafienia=${highlights.length}, data=${dateLine || "brak"}`);

  if (!highlights.length) return [];

  const title = highlights[0].length <= 110
    ? `PNGS: ${highlights[0]}`
    : "PNGS: Komunikat turystyczny (szlaki i dostępność tras)";
  const summary = highlights.slice(0, 3).join(" ").slice(0, 260);
  const isWarn = /(zamknięt|zakaz|niebezpiecz|wariant zimowy)/i.test(summary);

  return [
    {
      id: slugId("pngs", highlights[0]),
      category: "mountain",
      severity: isWarn ? "warn" : "info",
      scope: ["ALL"],
      audience: ["resident", "tourist"],
      title,
      summary,
      source: "PNGS",
      url,
      publishedAt: toIsoSafe(pubDate, 0),
      expiresAt: toIsoSafe(null, 24)
    }
  ];
}

// --- 5. GDDKiA (utrudnienia DK8, DK33, DK46) ---

async function fetchGddkiaRoads() {
  const url = "https://drogi.gddkia.gov.pl/informacje-drogowe/lista-utrudnien";
  const res = await fetchRaw(url);
  if (!res.ok) {
    console.warn(`[ALERTS][WARN] GDDKiA (${url}): ${res.error}`);
    return [];
  }

  const isSmallWaf =
    res.text.length < 25000 &&
    /incapsula|_Incapsula_Resource|Request unsuccessful|Access Denied|Attention Required/i.test(res.text);
  if (isSmallWaf) {
    console.warn(`[ALERTS][DIAG] GDDKiA: blokada WAF na runnerze (len=${res.text.length}) — zostaje szybki link`);
    return [];
  }

  const text = cleanText(res.text);
  const blocks = text.split(/(?=(?:Zderzenie|Wjechanie|Wypadnięcie|Prace|Roboty|Inne|Awaria|Zablokowanie|Utrudnienie|Pożar)\b)/i);
  const alerts = [];

  for (const rawBlock of blocks) {
    if (!/Województwo:\s*dolnośląskie/i.test(rawBlock)) continue;
    const roadMatch = rawBlock.match(/Droga:\s*([A-Z]{1,3}\d+[a-z]?)/i);
    const road = roadMatch ? roadMatch[1].toUpperCase() : "";
    const isCountyRoad = /^(DK8|DK33|DK46|8|33|46)$/i.test(road);
    if (!isCountyRoad && !KLODZKO_PLACES_RE.test(rawBlock)) continue;

    const startStr = rawBlock.match(/Data rozpoczęcia:\s*([^.]+?)(?=\s+Data wygaśnięcia:|$)/i)?.[1] || "";
    const endStr = rawBlock.match(/Data wygaśnięcia:\s*([^.]+?)(?=\s+Województwo:|$)/i)?.[1] || "";
    const desc = rawBlock.split(/Data rozpoczęcia:/i)[0].trim().slice(0, 240);
    if (!desc) continue;

    const isDanger = /(zablokowana|wypadek|pożar|nieprzejezdna)/i.test(desc);
    const startDate = parsePlDate(startStr);
    const endDate = parsePlDate(endStr);

    alerts.push({
      id: slugId("gddkia", `${road}-${desc.slice(0, 30)}-${startStr}`),
      category: "roads",
      severity: isDanger ? "danger" : "warn",
      scope: mapKlodzkoScope(desc, ["ALL"]),
      audience: ["resident", "tourist"],
      title: `GDDKiA ${road || "DK"}: ${desc.slice(0, 95)}`,
      summary: `${desc}${endStr ? ` (prognozowany koniec: ${endStr.trim()})` : ""}`.slice(0, 260),
      source: "GDDKiA",
      url,
      publishedAt: toIsoSafe(startDate, 0),
      expiresAt: toIsoSafe(endDate, 6)
    });
  }

  if (!alerts.length) {
    const hasDoln = /dolnośląskie/i.test(text);
    const sample = text.match(/.{0,60}(?:dolnośląskie|DK8|DK33|DK46|Województwo).{0,140}/i)?.[0] || text.slice(0, 180);
    console.log(`[ALERTS][DIAG] GDDKiA: len=${res.text.length}, hasDoln=${hasDoln}, sample="${sample}"`);
  } else {
    console.log(`[ALERTS][INFO] GDDKiA: utrudnienia=${alerts.length}`);
  }

  return alerts.slice(0, 8);
}

// --- 6. Tauron Dystrybucja (awarie i planowane wyłączenia) ---

async function fetchTauronOutages() {
  const now = new Date();
  const to = new Date(now.getTime() + 5 * 24 * 3600 * 1000);
  const fromIso = now.toISOString();
  const toIso = to.toISOString();

  const url = `https://www.tauron-dystrybucja.pl/waapi/outages/items?fromDate=${encodeURIComponent(fromIso)}&toDate=${encodeURIComponent(toIso)}`;
  const res = await fetchRaw(url, {
    accept: "application/json, text/plain, */*",
    headers: {
      "Referer": "https://www.tauron-dystrybucja.pl/wylaczenia",
      "Origin": "https://www.tauron-dystrybucja.pl",
      "X-Requested-With": "XMLHttpRequest"
    }
  });

  if (!res.ok) {
    console.warn(`[ALERTS][DIAG] Tauron (${res.status || "net"}): ${res.error}`);
    return [];
  }

  let data = null;
  try {
    data = JSON.parse(res.text);
  } catch {
    console.warn(`[ALERTS][DIAG] Tauron: odpowiedź nie-JSON (len=${res.text.length})`);
    return [];
  }

  const list = Array.isArray(data)
    ? data
    : [
        ...(Array.isArray(data?.CurrentOutages) ? data.CurrentOutages : []),
        ...(Array.isArray(data?.FutureOutages) ? data.FutureOutages : []),
        ...(Array.isArray(data?.OutageItems) ? data.OutageItems : []),
        ...(Array.isArray(data?.items) ? data.items : [])
      ];

  if (!list.length) {
    console.log(
      `[ALERTS][DIAG] Tauron: pusta lista (klucze=[${data && typeof data === "object" ? Object.keys(data).slice(0, 6).join(", ") : typeof data}])`
    );
    return [];
  }

  const alerts = [];
  for (const item of list) {
    const rawText = [
      item.Message,
      item.Description,
      item.Area,
      item.Location,
      item.City,
      item.Commune,
      item.District
    ]
      .filter(Boolean)
      .join(" ");

    if (!KLODZKO_PLACES_RE.test(rawText)) continue;

    const start = item.StartDate || item.FromDate || item.DateFrom || null;
    const end = item.EndDate || item.ToDate || item.DateTo || null;
    const isFault = Boolean(item.IsActive) || /awari/i.test(`${item.Type || ""} ${rawText}`);
    const scope = mapKlodzkoScope(rawText);

    alerts.push({
      id: slugId("tauron", `${item.OutageId || item.Id || ""}-${start || ""}-${rawText.slice(0, 24)}`),
      category: "media",
      severity: isFault ? "danger" : "warn",
      scope,
      audience: ["resident", "tourist"],
      title: isFault ? "Tauron: awaria zasilania" : "Tauron: planowane wyłączenie prądu",
      summary: rawText.replace(/\s+/g, " ").trim().slice(0, 260),
      source: "Tauron Dystrybucja",
      url: "https://www.tauron-dystrybucja.pl/wylaczenia",
      publishedAt: toIsoSafe(start, 0),
      expiresAt: toIsoSafe(end, 12)
    });
  }

  console.log(`[ALERTS][INFO] Tauron: wszystkich=${list.length}, Powiat Kłodzki=${alerts.length}`);
  return alerts.slice(0, 10);
}

// --- 7. Wodociągi (Wodociągi Kłodzkie + ZWiK Nowa Ruda) ---

async function fetchWaterUtility({ code, sourceName, feedUrl, pageUrl, scope }) {
  const alerts = [];
  const waterKw = /(awari|przerw|brak\s+wod|wyłącz|spadek\s+ciśnien|niezdatn|chlorow|płukani|remont\s+sieci|komunikat)/i;

  const rss = await fetchRaw(feedUrl, { accept: "application/rss+xml, application/xml, text/xml, */*;q=0.8" });
  let items = rss.ok ? parseRssItems(rss.text) : [];

  if (!items.length) {
    const html = await fetchRaw(pageUrl);
    if (!html.ok) {
      console.warn(`[ALERTS][WARN] ${code} (${pageUrl}): ${html.error}`);
      return [];
    }
    const anchorMatches = html.text.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi);
    for (const m of anchorMatches) {
      const title = cleanText(m[2]);
      const href = m[1];
      if (title.length < 12 || title.length > 180) continue;
      if (!waterKw.test(title)) continue;
      let link = pageUrl;
      try { link = new URL(href, pageUrl).href; } catch {}
      items.push({ title, link, pubDate: "", desc: "" });
    }
  }

  for (const it of items.slice(0, 10)) {
    const hay = `${it.title} ${it.desc}`;
    if (!waterKw.test(hay)) continue;
    const pubDate = parsePlDate(it.pubDate || hay);
    if (pubDate && !isWithinDays(pubDate, 7)) continue;
    if (!pubDate && !/(awari|przerw\w*\s+w\s+dostaw|brak\s+wody)/i.test(it.title)) continue;

    alerts.push({
      id: slugId(code.toLowerCase(), `${it.title}-${pubDate ? pubDate.toISOString().slice(0, 10) : ""}`),
      category: "media",
      severity: /(awari|brak\s+wody|niezdatn)/i.test(hay) ? "danger" : "warn",
      scope,
      audience: ["resident", "tourist"],
      title: `${sourceName}: ${it.title.slice(0, 110)}`,
      summary: (it.desc || it.title).slice(0, 240),
      source: sourceName,
      url: it.link || pageUrl,
      publishedAt: toIsoSafe(pubDate, 0),
      expiresAt: toIsoSafe(null, 24)
    });
  }

  console.log(`[ALERTS][INFO] ${code}: sprawdzono=${items.length}, aktywne=${alerts.length}`);
  return alerts.slice(0, 4);
}

// --- 8. Koleje Dolnośląskie (stan linii D9 / D90 / D91 / D92 / D96) ---

async function fetchKolejeDolnoslaskie() {
  const url = "https://kolejedolnoslaskie.pl/stan-linii/";
  const res = await fetchRaw(url);
  if (!res.ok) {
    console.warn(`[ALERTS][WARN] KD (${url}): ${res.error}`);
    return [];
  }

  const lines = stripTagsToLines(res.text);
  const alerts = [];
  const kdLineRe = /\b(D9|D90|D91|D92|D96|D6\/D96|D15)\b/;
  const kdDisruptRe = /(opóźnien|odwołan|utrudnien|zakłócen|awari|zastępcz\w*\s+komunikacj|wstrzyman|prace\s+torowe)/i;
  const kdOkRe = /(brak\s+zgłoszonych\s+utrudnień|ruch\s+bez\s+zakłóceń)/i;

  for (let i = 0; i < lines.length; i++) {
    const chunk = [lines[i], lines[i + 1] || "", lines[i + 2] || ""].join(" ");
    if (!kdDisruptRe.test(lines[i])) continue;
    if (kdOkRe.test(lines[i])) continue;
    if (!kdLineRe.test(chunk) && !KLODZKO_PLACES_RE.test(chunk)) continue;

    if (lines[i].length < 24 || /informacje\s+o\s+utrudnieniach|stan\s+linii/i.test(lines[i])) continue;

    const lineCode = chunk.match(kdLineRe)?.[1] || "KD";
    const summary = chunk.replace(/\s+/g, " ").trim().slice(0, 250);
    const isMajor = /(odwołan|wstrzyman|zastępcz)/i.test(summary);

    alerts.push({
      id: slugId("kd", `${lineCode}-${summary.slice(0, 45)}`),
      category: "transport",
      severity: isMajor ? "danger" : "warn",
      scope: mapKlodzkoScope(summary, ["ALL"]),
      audience: ["resident", "tourist"],
      title: `Koleje Dolnośląskie (${lineCode}): utrudnienia w ruchu`,
      summary,
      source: "Koleje Dolnośląskie",
      url,
      publishedAt: toIsoSafe(null, 0),
      expiresAt: toIsoSafe(null, 4)
    });
  }

  console.log(`[ALERTS][INFO] KD: aktywne=${alerts.length}`);
  return alerts.slice(0, 6);
}

// --- 9. PKS Kłodzko (komunikaty pasażerskie) ---

async function fetchPksKlodzko() {
  const feedUrl = "https://pks-klodzko.pl/feed/";
  const pageUrl = "https://pks-klodzko.pl/";
  const passKw = /(kurs|odwołan|zmian|rozkład|utrudnien|objazd|przystan|komunikat|święt|zawieszen|linia|autobus)/i;
  const ignoreKw = /(przetarg|prezes|konkurs|sprzedaż|wieczyst|wynik\s+konkursu|rada\s+nadzorcza|paliw)/i;

  const rss = await fetchRaw(feedUrl, { accept: "application/rss+xml, application/xml, text/xml, */*;q=0.8" });
  let items = rss.ok ? parseRssItems(rss.text) : [];

  if (!items.length) {
    const html = await fetchRaw(pageUrl);
    if (!html.ok) {
      console.warn(`[ALERTS][WARN] PKS (${pageUrl}): ${html.error}`);
      return [];
    }
    const anchorMatches = html.text.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi);
    for (const m of anchorMatches) {
      const title = cleanText(m[2]);
      const href = m[1];
      if (title.length < 14 || title.length > 160) continue;
      if (!passKw.test(title) || ignoreKw.test(title)) continue;
      let link = pageUrl;
      try { link = new URL(href, pageUrl).href; } catch {}
      items.push({ title, link, pubDate: "", desc: "" });
    }
  }

  const alerts = [];
  for (const it of items.slice(0, 12)) {
    const hay = `${it.title} ${it.desc}`;
    if (!passKw.test(hay) || ignoreKw.test(hay)) continue;
    const pubDate = parsePlDate(it.pubDate || hay);
    if (pubDate && !isWithinDays(pubDate, 14)) continue;

    alerts.push({
      id: slugId("pks", `${it.title}-${pubDate ? pubDate.toISOString().slice(0, 10) : ""}`),
      category: "transport",
      severity: /(odwołan|utrudnien|objazd|zawieszen)/i.test(hay) ? "warn" : "info",
      scope: mapKlodzkoScope(hay, ["ALL"]),
      audience: ["resident", "tourist"],
      title: `PKS Kłodzko: ${it.title.slice(0, 110)}`,
      summary: (it.desc || it.title).slice(0, 240),
      source: "PKS Kłodzko",
      url: it.link || pageUrl,
      publishedAt: toIsoSafe(pubDate, 0),
      expiresAt: toIsoSafe(null, 24)
    });
  }

  console.log(`[ALERTS][INFO] PKS: sprawdzono=${items.length}, aktywne=${alerts.length}`);
  return alerts.slice(0, 4);
}

// --- 10. Alerty ręczne (opcjonalne) ---

async function loadManualAlerts() {
  try {
    const raw = await fs.readFile(MANUAL_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function main() {
  const [
    meteo,
    hydroWarn,
    hydroStations,
    gios,
    gopr,
    pngs,
    gddkia,
    tauron,
    wzk,
    zwik,
    kd,
    pks,
    manual
  ] = await Promise.all([
    fetchImgwMeteo(),
    fetchImgwHydroWarnings(),
    fetchImgwHydroStations(),
    fetchGiosAir(),
    fetchGoprSudety(),
    fetchPngsNotices(),
    fetchGddkiaRoads(),
    fetchTauronOutages(),
    fetchWaterUtility({
      code: "WZK",
      sourceName: "Wodociągi Kłodzkie",
      feedUrl: "https://wodociagi-klodzkie.pl/category/awarie/feed/",
      pageUrl: "https://wodociagi-klodzkie.pl/category/awarie/",
      scope: ["MKL", "GKL"]
    }),
    fetchWaterUtility({
      code: "ZWIK",
      sourceName: "ZWiK Nowa Ruda",
      feedUrl: "https://zwiknowaruda.pl/feed/",
      pageUrl: "https://zwiknowaruda.pl/",
      scope: ["MNR", "GNR"]
    }),
    fetchKolejeDolnoslaskie(),
    fetchPksKlodzko(),
    loadManualAlerts()
  ]);

  const now = Date.now();
  const seen = new Set();
  const rank = { danger: 3, warn: 2, info: 1 };

  const activeAlerts = [
    ...meteo,
    ...hydroWarn,
    ...gios.alerts,
    ...gopr,
    ...pngs,
    ...gddkia,
    ...tauron,
    ...wzk,
    ...zwik,
    ...kd,
    ...pks,
    ...manual
  ]
    .filter((a) => {
      if (!a || !a.title) return false;
      if (a.expiresAt && Date.parse(a.expiresAt) <= now) return false;
      const key = a.id || `${a.source}|${a.title}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => (rank[b.severity] || 0) - (rank[a.severity] || 0));

  const payload = {
    updatedAt: new Date().toISOString(),
    conditions: {
      air: gios.air,
      hydro: hydroStations
    },
    alerts: activeAlerts,
    quickLinks: QUICK_LINKS
  };

  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify(payload, null, 2) + "\n", "utf8");
  console.log(
    `[ALERTS][OK] Zapisano alerts.json: alerts=${activeAlerts.length}, hydro=${hydroStations.length}, air=${gios.air.length}`
  );
}

main().catch((err) => {
  console.error("[ALERTS][FATAL]", err);
  process.exit(1);
});
