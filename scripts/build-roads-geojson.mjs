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
      console.warn(`[ROADS][WARN] ${endpoint}: ${err.message}`);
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

// Sklejanie relacji granicy administracyjnej z OSM w zamknięte wieloboki (rings)
function buildBoundaryRings(elements) {
  const rel = elements.find((e) => e.type === "relation" && Array.isArray(e.members));
  if (!rel) return [];

  const segs = rel.members
    .filter((m) => m.type === "way" && m.role === "outer" && Array.isArray(m.geometry) && m.geometry.length >= 2)
    .map((m) => m.geometry.map((p) => [round5(p.lon), round5(p.lat)]));

  const rings = [];
  const key = (pt) => `${pt[0]},${pt[1]}`;

  while (segs.length > 0) {
    const ring = [...segs.shift()];
    let changed = true;
    while (changed && key(ring[0]) !== key(ring[ring.length - 1])) {
      changed = false;
      const tail = key(ring[ring.length - 1]);
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (key(s[0]) === tail) {
          ring.push(...s.slice(1));
          segs.splice(i, 1);
          changed = true;
          break;
        }
        if (key(s[s.length - 1]) === tail) {
          ring.push(...s.slice(0, -1).reverse());
          segs.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

function pointInRing(pt, ring) {
  const [x, y] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distPointToSegMeters(pt, a, b) {
  const kx = 70600; // ok. 1° długości geogr. na szerokości Nowej Rudy (50.58°N)
  const ky = 111200; // ok. 1° szerokości geogr.
  const px = pt[0] * kx, py = pt[1] * ky;
  const ax = a[0] * kx, ay = a[1] * ky;
  const bx = b[0] * kx, by = b[1] * ky;
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointNearRing(pt, ring, tolMeters = 20) {
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    if (distPointToSegMeters(pt, ring[j], ring[i]) <= tolMeters) return true;
  }
  return false;
}

function pointInRings(pt, rings) {
  return rings.some((r) => pointInRing(pt, r) || pointNearRing(pt, r, 20));
}

// Przycinanie linii drogi do punktów leżących wewnątrz granicy miasta
function clipCoordsToRings(coords, rings) {
  if (!rings.length) return [coords];
  const parts = [];
  let current = [];
  for (const pt of coords) {
    if (pointInRings(pt, rings)) {
      current.push(pt);
    } else {
      if (current.length >= 2) parts.push(current);
      current = [];
    }
  }
  if (current.length >= 2) parts.push(current);
  return parts;
}

function classifyDkDw(tags) {
  const hw = String(tags.highway || "");
  const ref = String(tags.ref || "").toUpperCase();

  if (/\b(DW)?\d{3}\b/.test(ref)) {
    return { category: "regional", managerId: "dsdik" };
  }
  if (/\b(DK|S)?(8|33|46)\b/.test(ref)) {
    return { category: "national", managerId: "gddkia" };
  }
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
  const extraIds = Object.keys(overrides.byOsmId || {}).filter((id) => /^\d+$/.test(id));
  const extraWayQl = extraIds.length ? `way(id:${extraIds.join(",")});` : "";

  const ql = `
    [out:json][timeout:40];
    relation["boundary"="administrative"]["teryt:terc"="0208041"]->.mnr_rel;
    .mnr_rel map_to_area->.mnr;
    (
      .mnr_rel;
      way["highway"~"^(tertiary|unclassified|residential|living_street)(_link)?$"](area.mnr);
      ${extraWayQl}
    );
    out body geom;
  `;

  console.log("[ROADS][INFO] Pobieram granicę oraz drogi dla Miasta Nowej Rudy (TERC 0208041)...");
  const elements = await queryOverpass(ql);
  const boundaryRings = buildBoundaryRings(elements);
  console.log(`[ROADS][INFO] Zbudowano wieloboki granicy MNR: ${boundaryRings.length}`);

  const features = [];
  let countyCount = 0;
  let munCount = 0;
  let clippedOut = 0;

  for (const el of elements) {
    if (el.type !== "way" || !el.tags) continue;
    const coords = wayToCoords(el);
    if (!coords) continue;

    const cls = classifyMnr(el.tags, overrides, el.id);
    if (!cls) continue;

    const clippedParts = clipCoordsToRings(coords, boundaryRings);
    if (clippedParts.length === 0) {
      clippedOut++;
      continue;
    }

    const props = {
      c: cls.category,
      m: cls.managerId,
      r: el.tags.ref || "",
      n: el.tags.name || ""
    };
    if (cls.zud) props.z = cls.zud;

    for (const part of clippedParts) {
      if (cls.category === "county") countyCount++;
      else munCount++;

      features.push({
        type: "Feature",
        properties: props,
        geometry: {
          type: "LineString",
          coordinates: part
        }
      });
    }
  }

  const fc = { type: "FeatureCollection", features };
  await fs.writeFile(OUT_MNR, JSON.stringify(fc), "utf8");
  const kb = Math.round((await fs.stat(OUT_MNR)).size / 1024);
  console.log(
    `[ROADS][OK] roads-mnr.geojson: odcinki=${features.length} (powiatowe=${countyCount}, gminne=${munCount}, odrzucone poza granicą=${clippedOut}), rozmiar=${kb} KB`
  );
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
