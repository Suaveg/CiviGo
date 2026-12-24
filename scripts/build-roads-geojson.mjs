import fs from "node:fs/promises";
import path from "node:path";

const OUT_DK_DW = path.resolve("docs/data/roads-dk-dw.geojson");
const OUT_MNR = path.resolve("docs/data/roads-mnr.geojson");
const OVERRIDES_MNR = path.resolve("scripts/mnr-roads-overrides.json");

const OVERPASS_ENDPOINTS = [
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter"
];

function round5(n) {
  return Math.round(Number(n) * 1e5) / 1e5;
}

async function queryOverpass(ql) {
  let lastErr = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 45000);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        signal: ctrl.signal,
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": "LocalWatch-PowiatKlodzki/1.0 (https://github.com/Suaveg/LocalWatch)"
        },
        body: `data=${encodeURIComponent(ql)}`
      });
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status} z ${endpoint}`);
        console.warn(`[ROADS][WARN] ${lastErr.message}`);
        continue;
      }
      const json = await res.json();
      if (json && Array.isArray(json.elements)) {
        return json.elements;
      }
      lastErr = new Error(`Nieprawidłowy JSON z ${endpoint}`);
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error("Brak odpowiedzi z Overpass API");
}

async function loadOverrides(filePath) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return {
      byOsmId: parsed.byOsmId || {},
      byRef: parsed.byRef || {},
      byName: parsed.byName || {},
      ignoreNames: new Set((parsed.ignoreNames || []).map((s) => String(s).toLowerCase().trim()))
    };
  } catch (err) {
  console.error("[ROADS][ERROR] Nie udało się wczytać overrides:", err.message);
  return { byOsmId: {}, byRef: {}, byName: {}, ignoreNames: new Set() };
}
}

function wayToCoords(el) {
  if (!Array.isArray(el.geometry) || el.geometry.length < 2) return null;
  const coords = [];
  for (const pt of el.geometry) {
    const lon = round5(pt.lon);
    const lat = round5(pt.lat);
    const prev = coords[coords.length - 1];
    if (!prev || prev[0] !== lon || prev[1] !== lat) {
      coords.push([lon, lat]);
    }
  }
  return coords.length >= 2 ? coords : null;
}

function classifyDkDw(tags) {
  const hw = String(tags.highway || "");
  const ref = String(tags.ref || "").toUpperCase();

  // 1. Drogi wojewódzkie (3-cyfrowe numery, np. 381, 385, 386...) mają pierwszeństwo przed tagiem primary
  if (/\b(DW)?\d{3}\b/.test(ref)) {
    return { category: "regional", managerId: "dsdik" };
  }
  // 2. Drogi krajowe w Powiecie Kłodzkim
  if (/\b(DK|S)?(8|33|46)\b/.test(ref)) {
    return { category: "national", managerId: "gddkia" };
  }
  // 3. Fallback wyłącznie gdy brak numeru ref
  if (/^(trunk|primary)(_link)?$/.test(hw)) {
    return { category: "national", managerId: "gddkia" };
  }
  return { category: "regional", managerId: "dsdik" };
}

function classifyMnr(tags, overrides, osmId) {
  const name = String(tags.name || "").trim();
  const ref = String(tags.ref || "").trim();
  const hw = String(tags.highway || "");

  if (name && overrides.ignoreNames.has(name.toLowerCase())) {
    return null;
  }

  // 0. Korekta ręczna po konkretnym ID odcinka z OSM (najwyższy priorytet)
  const idOv = osmId ? overrides.byOsmId?.[String(osmId)] : null;
  if (idOv) {
    const cat = idOv.category === "county" ? "county" : "municipal";
    return {
      category: cat,
      managerId: cat === "county" ? "zdp-klodzko" : "um-nowa-ruda",
      zud: idOv.zud || ""
    };
  }

  // 1. Korekty ręczne po ref lub nazwie
  const refKey = Object.keys(overrides.byRef).find(
    (k) => k.toUpperCase() === ref.toUpperCase()
  );
  if (refKey) {
    const ov = overrides.byRef[refKey];
    const cat = ov.category === "county" ? "county" : "municipal";
    return {
      category: cat,
      managerId: cat === "county" ? "zdp-klodzko" : "um-nowa-ruda",
      zud: ov.zud || ""
    };
  }

  const nameKey = Object.keys(overrides.byName).find(
    (k) => k.toLowerCase() === name.toLowerCase()
  );
  if (nameKey) {
    const ov = overrides.byName[nameKey];
    const cat = ov.category === "county" ? "county" : "municipal";
    return {
      category: cat,
      managerId: cat === "county" ? "zdp-klodzko" : "um-nowa-ruda",
      zud: ov.zud || ""
    };
  }

  // 2. Automat z tagów OSM i numerów dróg powiatowych 33xxD
  const isCountyRef = /\b33\d{2}D\b/i.test(ref);
  const isTertiary = /^tertiary(_link)?$/.test(hw);

  if (isCountyRef || isTertiary) {
    return { category: "county", managerId: "zdp-klodzko", zud: "" };
  }
  return { category: "municipal", managerId: "um-nowa-ruda", zud: "" };
}

async function buildDkDw() {
  const ql = `
    [out:json][timeout:40];
    area["boundary"="administrative"]["admin_level"="6"]["name"="powiat kłodzki"]->.powiat;
    (
      way["highway"~"^(trunk|primary|secondary)(_link)?$"](area.powiat);
    );
    out body geom;
  `;

  console.log("[ROADS][INFO] Pobieram drogi DK/DW dla Powiatu Kłodzkiego...");
  const elements = await queryOverpass(ql);
  const features = [];
  let natCount = 0;
  let regCount = 0;

  for (const el of elements) {
    if (el.type !== "way" || !el.tags) continue;
    const coords = wayToCoords(el);
    if (!coords) continue;

    const cls = classifyDkDw(el.tags);
    if (cls.category === "national") natCount++;
    else regCount++;

    features.push({
      type: "Feature",
      properties: {
        c: cls.category,
        m: cls.managerId,
        r: el.tags.ref || "",
        n: el.tags.name || ""
      },
      geometry: {
        type: "LineString",
        coordinates: coords
      }
    });
  }

  const fc = { type: "FeatureCollection", features };
  await fs.writeFile(OUT_DK_DW, JSON.stringify(fc), "utf8");
  const kb = Math.round((await fs.stat(OUT_DK_DW)).size / 1024);
  console.log(`[ROADS][OK] roads-dk-dw.geojson: odcinki=${features.length} (DK=${natCount}, DW=${regCount}), rozmiar=${kb} KB`);
}

async function buildMnr() {
  const overrides = await loadOverrides(OVERRIDES_MNR);
  const ql = `
    [out:json][timeout:40];
    area["boundary"="administrative"]["teryt:terc"="0208041"]->.mnr;
    (
      way["highway"~"^(tertiary|unclassified|residential|living_street)(_link)?$"](area.mnr);
    );
    out body geom;
  `;

  console.log("[ROADS][INFO] Pobieram drogi powiatowe i gminne dla Miasta Nowej Rudy (TERC 0208041)...");
  const elements = await queryOverpass(ql);
  const features = [];
  let countyCount = 0;
  let munCount = 0;

  for (const el of elements) {
    if (el.type !== "way" || !el.tags) continue;
    const coords = wayToCoords(el);
    if (!coords) continue;

    const cls = classifyMnr(el.tags, overrides, el.id);
    if (!cls) continue;

    if (cls.category === "county") countyCount++;
    else munCount++;

    const props = {
      c: cls.category,
      m: cls.managerId,
      r: el.tags.ref || "",
      n: el.tags.name || ""
    };
    if (cls.zud) props.z = cls.zud;

    features.push({
      type: "Feature",
      properties: props,
      geometry: {
        type: "LineString",
        coordinates: coords
      }
    });
  }

  const fc = { type: "FeatureCollection", features };
  await fs.writeFile(OUT_MNR, JSON.stringify(fc), "utf8");
  const kb = Math.round((await fs.stat(OUT_MNR)).size / 1024);
  console.log(`[ROADS][OK] roads-mnr.geojson: odcinki=${features.length} (powiatowe=${countyCount}, gminne=${munCount}), rozmiar=${kb} KB`);
}

async function main() {
  try {
    await buildDkDw();
  } catch (err) {
    console.warn("[ROADS][WARN] Pomijam aktualizację DK/DW (zostaje poprzedni plik):", err.message);
  }
  await new Promise((r) => setTimeout(r, 2000));
  await buildMnr();
}

main().catch((err) => {
  console.error("[ROADS][FATAL]", err);
  process.exit(1);
});
