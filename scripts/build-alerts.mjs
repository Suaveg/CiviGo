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
  { code: "GDDKIA", name: "GDDKiA — drogi krajowe (DK8, DK33, DK46)", category: "roads", url: "https://drogi.gddkia.gov.pl/" },
  { code: "GOPR", name: "Grupa Sudecka GOPR", category: "mountain", url: "https://www.gopr.org/" },
  { code: "PNGS", name: "Park Narodowy Gór Stołowych", category: "mountain", url: "https://pngs.gov.pl/" },
  { code: "TAURON", name: "Tauron Dystrybucja — wyłączenia", category: "media", url: "https://www.tauron-dystrybucja.pl/wylaczenia" },
  { code: "ZWIK", name: "ZWiK Nowa Ruda — awarie", category: "media", url: "https://zwik.nowaruda.pl/" },
  { code: "WZK", name: "Wodociągi Ziemi Kłodzkiej", category: "media", url: "https://wzk.klodzko.pl/" },
  { code: "KD", name: "Koleje Dolnośląskie — utrudnienia", category: "transport", url: "https://kolejedolnoslaskie.pl/" },
  { code: "PKS", name: "PKS Kłodzko — komunikaty", category: "transport", url: "https://www.pks-klodzko.pl/" }
];

async function fetchJson(url, timeoutMs = 15000, retries = 1) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: {
          "User-Agent": "LocalWatch/1.0 (+https://github.com/Suaveg/LocalWatch)",
          "Accept": "application/json"
        }
      });
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.noRetry = res.status >= 400 && res.status < 500;
        throw err;
      }
      return await res.json();
    } catch (err) {
      const cause = err.cause?.code || err.cause?.message || "";
      const detail = cause ? `${err.message} (${cause})` : err.message;
      if (!err.noRetry && attempt < retries) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      console.warn(`[ALERTS][WARN] ${url}: ${detail}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function toIsoSafe(val, fallbackHours = 12) {
  if (val) {
    const normalized = String(val).trim().replace(" ", "T");
    const d = new Date(normalized);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date(Date.now() + fallbackHours * 3600 * 1000).toISOString();
}

function mapImgwSeverity(stopien) {
  const lvl = Number(stopien) || 1;
  if (lvl >= 3) return "danger";
  if (lvl >= 1) return "warn";
  return "info";
}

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

async function fetchGiosAir() {
  // Publiczny wykaz stacji GIOŚ (warto zweryfikować w logu, czy bieżąca wersja API zwraca REST czy v1/rest)
  const stations = await fetchJson("https://api.gios.gov.pl/pjp-api/rest/station/findAll");
  if (!Array.isArray(stations)) return { air: null, alerts: [] };

  const target = stations.find((s) => /kłodzko|nowa ruda|kudowa/i.test(`${s.stationName || ""} ${s.city?.name || ""}`));
  if (!target?.id) return { air: null, alerts: [] };

  const idx = await fetchJson(`https://api.gios.gov.pl/pjp-api/rest/aqindex/getIndex/${target.id}`);
  const sensors = await fetchJson(`https://api.gios.gov.pl/pjp-api/rest/station/sensors/${target.id}`);

  let pm10 = null;
  let pm25 = null;
  let measuredAt = idx?.stCalcDate || null;

  if (Array.isArray(sensors)) {
    for (const code of ["PM10", "PM2.5"]) {
      const sensor = sensors.find((x) => x.param?.paramCode === code);
      if (!sensor?.id) continue;
      const d = await fetchJson(`https://api.gios.gov.pl/pjp-api/rest/data/getData/${sensor.id}`);
      const latest = Array.isArray(d?.values) ? d.values.find((v) => v.value !== null) : null;
      if (latest) {
        if (code === "PM10") pm10 = Math.round(latest.value);
        if (code === "PM2.5") pm25 = Math.round(latest.value);
        measuredAt = measuredAt || latest.date;
      }
    }
  }

  const indexName = idx?.stIndexLevel?.indexLevelName || null;
  const alerts = [];
  if (pm10 !== null && pm10 >= 80) {
    alerts.push({
      id: `gios-air-${target.id}-${(measuredAt || "").slice(0, 13)}`,
      category: "air",
      severity: pm10 >= 150 ? "danger" : "warn",
      scope: ["ALL"],
      audience: ["resident", "tourist"],
      title: `Jakość powietrza (${target.city?.name || target.stationName}): ${indexName || "podwyższony pył"}`,
      summary: `PM10: ${pm10} µg/m³${pm25 !== null ? `, PM2.5: ${pm25} µg/m³` : ""}.`,
      source: "GIOŚ",
      url: "https://powietrze.gios.gov.pl/",
      publishedAt: toIsoSafe(measuredAt, 0),
      expiresAt: toIsoSafe(null, 3)
    });
  }

  return {
    air: {
      station: target.stationName || target.city?.name || "Powiat Kłodzki",
      pm10,
      pm25,
      index: indexName,
      measuredAt,
      sourceUrl: "https://powietrze.gios.gov.pl/"
    },
    alerts
  };
}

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
  const [meteo, hydroWarn, hydroStations, gios, manual] = await Promise.all([
    fetchImgwMeteo(),
    fetchImgwHydroWarnings(),
    fetchImgwHydroStations(),
    fetchGiosAir(),
    loadManualAlerts()
  ]);

  const now = Date.now();
  const activeAlerts = [...meteo, ...hydroWarn, ...gios.alerts, ...manual]
    .filter((a) => a && a.title && (!a.expiresAt || Date.parse(a.expiresAt) > now))
    .sort((a, b) => {
      const rank = { danger: 3, warn: 2, info: 1 };
      return (rank[b.severity] || 0) - (rank[a.severity] || 0);
    });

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
    `[ALERTS][OK] Zapisano alerts.json: alerts=${activeAlerts.length}, hydro=${hydroStations.length}, air=${gios.air ? gios.air.station : "brak"}`
  );
}

main().catch((err) => {
  console.error("[ALERTS][FATAL]", err);
  process.exit(1);
});
