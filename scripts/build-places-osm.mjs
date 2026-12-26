#!/usr/bin/env node
/**
 * LocalWatch — Generator bazy miejsc publicznych i przyrodniczych z OpenStreetMap (#8.3)
 * Wymaga Node.js 20+ (wbudowany fetch). Zero zewnętrznych zależności.
 *
 * Działanie:
 *  1. Zachowuje wszystkie ręcznie dodane miejsca z docs/data/places.json (source !== "osm").
 *  2. Pobiera z Overpass API (OSM) obiekty publiczne, przyrodnicze, zabytkowe i PTTK
 *     w granicach Powiatu Kłodzkiego.
 *  3. Przypisuje dokładny kod gminy (MNR, GNR, RAD, ...) na podstawie
 *     docs/data/boundaries-klodzko.geojson (point-in-polygon).
 *  4. Usuwa duplikaty (bliskość < 150 m lub ta sama znormalizowana nazwa).
 *  5. Zapisuje zaktualizowany plik docs/data/places.json.
 *
 * Użycie:
 *   node scripts/build-places-osm.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { resolveRegion } from "./lib/regions.mjs";

const REGION = resolveRegion();
const DATA_DIR = REGION.dataDir;
const PLACES_PATH = REGION.dataPath("places.json");
const BOUNDARIES_PATH = REGION.dataPath(REGION.roadsGeo?.boundaries || "boundaries-klodzko.geojson");

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter"
];

// Bbox regionu (south, west, north, east) z regions.json
const _b = REGION.map?.bounds;
const BBOX = Array.isArray(_b) && _b.length === 2
  ? `${_b[0][0]},${_b[0][1]},${_b[1][0]},${_b[1][1]}`
  : "50.08,16.18,50.70,17.05";

const MUNI_NAME_TO_JST = {
  "nowa ruda": "MNR",
  "miasto nowa ruda": "MNR",
  "gmina nowa ruda": "GNR",
  "radków": "RAD",
  "kłodzko": "MKL",
  "miasto kłodzko": "MKL",
  "gmina kłodzko": "GKL",
  "duszniki-zdrój": "DUS",
  "kudowa-zdrój": "KUD",
  "polanica-zdrój": "POL",
  "bystrzyca kłodzka": "BYS",
  "lądek-zdrój": "LAD",
  "stronie śląskie": "STR",
  "międzylesie": "MIE",
  "szczytna": "SZC",
  "lewin kłodzki": "LEN"
};

function normName(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function slugify(s) {
  return normName(s).replace(/\s+/g, "-").slice(0, 40) || "obiekt";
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

function pointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect =
      (yi > lat) !== (yj > lat) &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function loadBoundaries() {
  if (!fs.existsSync(BOUNDARIES_PATH)) {
    throw new Error(`Brak pliku granic: ${BOUNDARIES_PATH}`);
  }
  const geo = JSON.parse(fs.readFileSync(BOUNDARIES_PATH, "utf8"));
  const munis = [];
  for (const f of geo.features || []) {
    if (f.properties?.t !== "gmina") continue;
    const rawName = String(f.properties?.n || "").trim();
    const low = rawName.toLowerCase();
    let jst = f.properties?.jst || MUNI_NAME_TO_JST[low] || null;
    if (!jst) {
      if (low.includes("nowa ruda") && low.includes("wiejsk")) jst = "GNR";
      else if (low.includes("nowa ruda")) jst = "MNR";
      else if (low.includes("kłodzko") && low.includes("wiejsk")) jst = "GKL";
      else if (low.includes("kłodzko") && low.includes("lewin")) jst = "LEN";
      else if (low.includes("kłodzko")) jst = "MKL";
      else if (low.includes("radk")) jst = "RAD";
      else if (low.includes("dusznik")) jst = "DUS";
      else if (low.includes("kudow")) jst = "KUD";
      else if (low.includes("polanic")) jst = "POL";
      else if (low.includes("bystrzyc")) jst = "BYS";
      else if (low.includes("lądek") || low.includes("ladek")) jst = "LAD";
      else if (low.includes("stronie")) jst = "STR";
      else if (low.includes("międzyles") || low.includes("miedzyles")) jst = "MIE";
      else if (low.includes("szczytn")) jst = "SZC";
    }
    if (!jst) continue;
    const geom = f.geometry;
    const polys =
      geom?.type === "Polygon"
        ? [geom.coordinates]
        : geom?.type === "MultiPolygon"
          ? geom.coordinates
          : [];
    if (polys.length) {
      munis.push({ jst, name: rawName, polys });
    }
  }
  return munis;
}

function findJstForPoint(lat, lng, munis) {
  for (const m of munis) {
    for (const poly of m.polys) {
      if (poly.length && pointInRing(lng, lat, poly[0])) {
        const inHole = poly.slice(1).some((hole) => pointInRing(lng, lat, hole));
        if (!inHole) return m.jst;
      }
    }
  }
  return null;
}

function buildOverpassQuery() {
  return `
[out:json][timeout:45];
(
  // Punkty i wieże widokowe
  nwr["tourism"="viewpoint"]["name"](${BBOX});
  nwr["man_made"="tower"]["tower:type"="observation"]["name"](${BBOX});

  // Przyroda: wodospady, jaskinie, rezerwaty, nazwane skały, wybitne szczyty
  nwr["natural"="waterfall"]["name"](${BBOX});
  nwr["natural"="cave_entrance"]["name"](${BBOX});
  nwr["leisure"="nature_reserve"]["name"](${BBOX});
  node["natural"="peak"]["name"]["ele"](${BBOX});
  nwr["natural"="rock"]["name"]["tourism"](${BBOX});

  // Zabytki publiczne: zamki, ruiny, forty, pomniki z Wikipedią/heritage
  nwr["historic"~"^(castle|ruins|fort)$"]["name"](${BBOX});
  nwr["historic"="monument"]["name"]["wikipedia"](${BBOX});
  nwr["amenity"="place_of_worship"]["name"]["wikipedia"](${BBOX});

  // Schroniska górskie (głównie PTTK / otwarte)
  nwr["tourism"~"^(alpine_hut|wilderness_hut)$"]["name"](${BBOX});
);
out center tags;
`.trim();
}

async function fetchOverpass(query) {
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Odpytuję Overpass API: ${endpoint}`);
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": "LocalWatch-OSM-Builder/1.0"
        },
        body: "data=" + encodeURIComponent(query)
      });
      if (!res.ok) {
        console.warn(`Overpass HTTP ${res.status} z ${endpoint}`);
        continue;
      }
      return await res.json();
    } catch (err) {
      console.warn(`Błąd połączenia z ${endpoint}:`, err.message);
    }
  }
  throw new Error("Nie udało się pobrać danych z żadnego serwera Overpass API.");
}

function classifyOsmElement(tags) {
  const name = String(tags.name || "").trim();
  if (!name || name.length < 3) return null;

  // Wyklucz prywatne hotele/restauracje, jeśli przypadkiem mają tag historic=castle
  if (tags.tourism === "hotel" || tags.tourism === "guest_house" || tags.amenity === "restaurant") {
    return null;
  }

  if (tags["tower:type"] === "observation" || tags.tourism === "viewpoint") {
    return {
      category: "nature",
      categoryLabel: tags["tower:type"] === "observation" ? "Wieża widokowa" : "Punkt widokowy",
      desc: tags.description || (tags.ele ? `Punkt widokowy (${tags.ele} m n.p.m.) w Powiecie Kłodzkim.` : "Punkt widokowy w Powiecie Kłodzkim.")
    };
  }
  if (tags.natural === "waterfall") {
    return {
      category: "nature",
      categoryLabel: "Wodospad",
      desc: tags.description || "Naturalny wodospad w Powiecie Kłodzkim."
    };
  }
  if (tags.natural === "cave_entrance") {
    return {
      category: "nature",
      categoryLabel: "Jaskinia",
      desc: tags.description || "Obiekt przyrodniczy / jaskinia w Powiecie Kłodzkim."
    };
  }
  if (tags.leisure === "nature_reserve") {
    return {
      category: "nature",
      categoryLabel: "Rezerwat przyrody",
      desc: tags.description || "Obszar chroniony — rezerwat przyrody."
    };
  }
  if (tags.natural === "peak") {
    const ele = parseFloat(String(tags.ele || "").replace(",", "."));
    if (!Number.isFinite(ele) || ele < 650) return null; // tylko wybitniejsze szczyty >= 650 m
    return {
      category: "nature",
      categoryLabel: "Szczyt górski",
      desc: `Szczyt górski o wysokości ${Math.round(ele)} m n.p.m.`
    };
  }
  if (tags.natural === "rock") {
    return {
      category: "nature",
      categoryLabel: "Formacja skalna",
      desc: tags.description || "Ciekawa formacja skalna i punkt turystyczny."
    };
  }
  if (tags.tourism === "alpine_hut" || tags.tourism === "wilderness_hut") {
    return {
      category: "stay",
      categoryLabel: "Schronisko górskie",
      desc: tags.description || "Schronisko lub chata górska przy szlakach turystycznych."
    };
  }
  if (tags.historic === "castle" || tags.historic === "ruins" || tags.historic === "fort") {
    const lbl = tags.historic === "fort" ? "Fortyfikacja" : tags.historic === "ruins" ? "Ruiny / zabytek" : "Zamek / pałac";
    return {
      category: "sights",
      categoryLabel: lbl,
      desc: tags.description || "Historyczny obiekt zabytkowy w Powiecie Kłodzkim."
    };
  }
  if (tags.historic === "monument") {
    return {
      category: "sights",
      categoryLabel: "Pomnik / zabytek",
      desc: tags.description || "Obiekt historyczny i miejsce pamięci."
    };
  }
  if (tags.amenity === "place_of_worship") {
    return {
      category: "sights",
      categoryLabel: "Zabytek sakralny",
      desc: tags.description || "Zabytkowy obiekt sakralny w Powiecie Kłodzkim."
    };
  }
  return null;
}

async function main() {
  const munis = loadBoundaries();
  console.log(`Wczytano granice ${munis.length} gmin.`);

  const existingJson = fs.existsSync(PLACES_PATH)
    ? JSON.parse(fs.readFileSync(PLACES_PATH, "utf8"))
    : { updatedAt: "", places: [] };

  // Zachowaj wszystkie miejsca ręczne (niepochodzące z OSM)
  const curated = (existingJson.places || []).filter((p) => p.source !== "osm");
  console.log(`Zachowano ${curated.length} ręcznie zweryfikowanych miejsc.`);

  const osmJson = await fetchOverpass(buildOverpassQuery());
  const elements = Array.isArray(osmJson.elements) ? osmJson.elements : [];
  console.log(`Pobrano ${elements.length} surowych obiektów z Overpass API.`);

  const merged = [...curated];
  const seenIds = new Set(curated.map((p) => p.id));
  let added = 0;

  for (const el of elements) {
    const tags = el.tags || {};
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (typeof lat !== "number" || typeof lng !== "number") continue;

    const classified = classifyOsmElement(tags);
    if (!classified) continue;

    const jst = findJstForPoint(lat, lng, munis);
    if (!jst) continue; // poza Powiatem Kłodzkim

    const name = String(tags.name).trim();
    const nName = normName(name);

    // Deduplikacja po nazwie lub odległości < 150 m dla tej samej kategorii / podobnej nazwy
    const isDup = merged.some((m) => {
      if (normName(m.name) === nName) return true;
      if (typeof m.lat === "number" && typeof m.lng === "number") {
        const dist = distanceMeters(lat, lng, m.lat, m.lng);
        if (dist < 120) return true;
      }
      return false;
    });
    if (isDup) continue;

    let id = `osm-${jst.toLowerCase()}-${slugify(name)}`;
    let suffix = 2;
    while (seenIds.has(id)) {
      id = `osm-${jst.toLowerCase()}-${slugify(name)}-${suffix++}`;
    }
    seenIds.add(id);

    const address = [tags["addr:street"], tags["addr:housenumber"], tags["addr:city"]]
      .filter(Boolean)
      .join(" ")
      .trim();

    merged.push({
      id,
      jst,
      tier: "public",
      source: "osm",
      category: classified.category,
      categoryLabel: classified.categoryLabel,
      name,
      desc: classified.desc,
      address: address || "",
      mapUrl: `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(5)},${lng.toFixed(5)}`,
      url: "",
      lat: Number(lat.toFixed(5)),
      lng: Number(lng.toFixed(5))
    });
    added++;
  }

  const out = {
    updatedAt: new Date().toISOString().slice(0, 10),
    places: merged
  };

  fs.writeFileSync(PLACES_PATH, JSON.stringify(out, null, 2) + "\n", "utf8");
  console.log(`Zapisano ${merged.length} miejsc (+${added} nowych z OSM) do ${PLACES_PATH}.`);
}

main().catch((err) => {
  console.error("Błąd:", err);
  process.exit(1);
});
