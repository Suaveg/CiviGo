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
          "Accept": "application/ld+json, application/json;q=0.9, */*;q=0.8"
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

function extractList(data, keys = []) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  for (const k of keys) {
    if (Array.isArray(data[k])) return data[k];
  }
  return Object.values(data).find((v) => Array.isArray(v)) || [];
}

function mapAirScope(text) {
  const t = String(text || "").toLowerCase();
  if (t.includes("nowa ruda")) return ["MNR", "GNR"];
  if (t.includes("kłodzko")) return ["MKL", "GKL"];
  if (t.includes("kudow")) return ["KUD"];
  if (t.includes("polanic")) return ["POL"];
  if (t.includes("dusznik")) return ["DUS"];
  if (t.includes("bystrzyc")) return ["BYS"];
  if (t.includes("lądek")) return ["LAD"];
  if (t.includes("stroni")) return ["STR"];
  if (t.includes("szczytn")) return ["SZC"];
  if (t.includes("międzyles")) return ["MIE"];
  if (t.includes("radk")) return ["RAD"];
  if (t.includes("lewin")) return ["LEN"];
  return ["ALL"];
}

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
    if (raw) {
      console.warn(
        `[ALERTS][DIAG] GIOS ${ep.name}: odpowiedź bez listy stacji, klucze=[${Object.keys(raw).slice(0, 6).join(", ")}]`
      );
    }
  }

  if (!active || stations.length === 0) {
    return { air: [], alerts: [] };
  }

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

  if (matches.length === 0) {
    console.warn(
      `[ALERTS][DIAG] GIOS ${active.name}: pobrano ${normalized.length} stacji, brak trafień dla Powiatu Kłodzkiego`
    );
    return { air: [], alerts: [] };
  }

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

    const sensors = extractList(sensorsRaw, [
      "Lista stanowisk pomiarowych dla podanej stacji"
    ]);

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

    const indexName =
      idx?.stIndexLevel?.indexLevelName ??
      idx["Nazwa kategorii indeksu"] ??
      null;

    const scope = mapAirScope(`${st.city} ${st.name}`);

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
