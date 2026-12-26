import fs from "node:fs";
import path from "node:path";

const REGIONS_FILE = path.resolve("docs/data/regions.json");

export function loadRegionsRegistry() {
  const raw = fs.readFileSync(REGIONS_FILE, "utf8");
  return JSON.parse(raw);
}

export function getCliRegionId(argv = process.argv.slice(2)) {
  const arg = argv.find((a) => a.startsWith("--region="));
  return arg ? arg.slice("--region=".length).trim() : null;
}

export function resolveRegion(regionId = null) {
  const registry = loadRegionsRegistry();
  const enabled = (registry.regions || []).filter((r) => r && r.enabled !== false);
  const targetId = regionId || getCliRegionId() || registry.defaultRegion;
  const region = enabled.find((r) => r.id === targetId) || enabled[0];

  if (!region) {
    throw new Error(`Nie znaleziono aktywnego regionu dla id="${targetId}" w docs/data/regions.json`);
  }

  const relBase = String(region.dataBase || "./data").replace(/^\.\//, "").replace(/\/+$/, "");
  const dataDir = path.resolve("docs", relBase);

  return {
    ...region,
    dataDir,
    dataPath: (filename) => path.join(dataDir, filename)
  };
}

export function listEnabledRegions() {
  const registry = loadRegionsRegistry();
  return (registry.regions || [])
    .filter((r) => r && r.enabled !== false)
    .map((r) => resolveRegion(r.id));
}
