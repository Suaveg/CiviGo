const APP_VERSION = "2.0.0 beta";
const STORAGE_KEY = "civigo_prefs_v2";
const THEME_KEY = "civigo_theme_v2";
const ASSET_VER = "200";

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
    activeView: "resident", // "resident" | "tourist"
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
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    return mergeState(saved);
  } catch {
    return createDefaultState();
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignoruj błędy pamięci prywatnej
  }
}

let config = { jst: FALLBACK_JST.slice() };
let boundaries = null;
let boundariesLoaded = false;
let state = loadState();
let suggestedMatch = null; // { id, name, outside }
let lastMainTab = "entries";
let currentTab = "entries";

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
  } catch {
    // ignoruj
  }
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme");
  applyTheme(current === "dark" ? "light" : "dark");
}

// --- Granice JST (Point-in-Polygon) ---
function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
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
    if (geom.type === "Polygon" && pointInPolygon(lon, lat, geom.coordinates)) {
      return props;
    }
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
    if (res.ok) {
      boundaries = await res.json();
    }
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
  const banner = document.getElementById("gpsSuggestBanner");
  if (banner) banner.classList.add("hidden");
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

      if (hit) {
        const jstId = hit.jst;
        const jstName = hit.name || getJstMeta(jstId).name;
        const home = state.resident.defaultJst;
        const isOutsideHome = !home.includes(jstId);

        state.tourist.coords = { lat: Number(lat.toFixed(5)), lon: Number(lon.toFixed(5)) };

        if (state.activeView === "resident" && isOutsideHome) {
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

      // Poza granicami z boundaries.geojson
      state.tourist.coords = { lat: Number(lat.toFixed(5)), lon: Number(lon.toFixed(5)) };
      suggestedMatch = { id: "POZA_REGIONEM", name: "Poza obsługiwanym regionem", outside: true };
      showGpsBanner(
        "Poza obsługiwanym regionem",
        `Współrzędne ${lat.toFixed(4)}, ${lon.toFixed(4)}. Włączyć uniwersalny pakiet turystyczny?`
      );
      setStatus("GPS: poza regionem");
    },
    (err) => {
      if (btn) btn.disabled = false;
      const msg =
        err && err.code === 1
          ? "Brak zgody na lokalizację GPS."
          : "Nie udało się pobrać pozycji GPS.";
      setStatus(msg);
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
  );
}

// --- Nawigacja i widoki ---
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

function renderEntries() {
  const isTourist = state.activeView === "tourist";
  const heading = document.getElementById("entriesHeading");
  const scope = document.getElementById("entriesScope");
  const listEl = document.getElementById("entriesList");

  if (heading) {
    heading.textContent = isTourist ? "Komunikaty dla turysty" : "Wpisy i komunikaty";
  }

  if (isTourist) {
    const activeEventsJst = getEffectiveJst("events");
    const regionText = state.tourist.outsideRegion
      ? "Poza obsługiwanym regionem (tryb awaryjny)"
      : getJstMeta(state.tourist.currentJst).name;

    if (scope) {
      scope.textContent = `Tryb: Turysta • Obszar: ${regionText} • Aktywne JST: ${formatJstList(activeEventsJst)}`;
    }
    if (listEl) {
      listEl.innerHTML = state.tourist.outsideRegion
        ? `<div class="notice">Jesteś poza zdefiniowanymi granicami. W kolejnym etapie włączymy tu ostrzeżenia IMGW, kartę alarmową 112/GOPR oraz mapę OSM.</div>`
        : `<p class="section-sub">Podgląd wydarzeń i komunikatów dla obszaru <strong>${regionText}</strong>. Pełny feed podepniemy w kolejnym etapie.</p>`;
    }
    return;
  }

  const activeEntriesJst = getEffectiveJst("entries");
  if (scope) {
    scope.textContent = `Tryb: Mieszkaniec • Aktywne JST: ${formatJstList(activeEntriesJst)}`;
  }
  if (listEl) {
    listEl.innerHTML = `<p class="section-sub">Gotowy szkielet — tu podepniemy <code>feed-full.json</code> z automatów.</p>`;
  }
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
        <p class="section-sub" style="margin:4px 0 8px">Używane przez moduły z włączonym dziedziczeniem (nie zmieniają się przy przejściu w tryb Turysty).</p>
        <div>
          ${config.jst
            .map((j) => {
              const checked = profile.defaultJst.includes(j.id);
              return `<label style="margin-right:12px;display:inline-flex;align-items:center;gap:4px">
                <input type="checkbox" data-default-jst="${j.id}" ${checked ? "checked" : ""} /> ${j.short || j.name}
              </label>`;
            })
            .join("")}
        </div>
      </div>`
    : `
      <div class="notice" style="margin-bottom:12px">
        Aktywny obszar turysty: <strong>${
          state.tourist.outsideRegion
            ? "Poza regionem (tryb awaryjny)"
            : getJstMeta(state.tourist.currentJst).name
        }</strong>.
      </div>`;

  const modulesHtml = Object.keys(MODULE_LABELS)
    .map((key) => {
      const mod = profile.modules[key];
      const activeList = getEffectiveJst(key);
      const disabledChecks = !mod.enabled || (isResident && mod.inherit);

      const checks = config.jst
        .map((j) => {
          const checked = mod.inherit ? profile.defaultJst.includes(j.id) : mod.jst.includes(j.id);
          return `<label style="margin-right:12px;display:inline-flex;align-items:center;gap:4px;opacity:${disabledChecks ? 0.6 : 1}">
            <input type="checkbox" data-mod="${key}" data-jst="${j.id}" ${checked ? "checked" : ""} ${disabledChecks ? "disabled" : ""} /> ${j.short || j.name}
          </label>`;
        })
        .join("");

      return `
        <div class="card" style="padding:12px;margin-bottom:10px">
          <div class="toggle-row" style="border:none;padding:0 0 8px">
            <strong>${MODULE_LABELS[key]}</strong>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:13.5px">
              <input type="checkbox" data-mod-enabled="${key}" ${mod.enabled ? "checked" : ""} /> Włączony
            </label>
          </div>
          <div style="font-size:13px;color:var(--muted);margin-bottom:8px">
            Aktywne JST: ${formatJstList(activeList)}
          </div>
          ${
            isResident
              ? `<label style="display:block;margin-bottom:8px;opacity:${mod.enabled ? 1 : 0.6}">
                  <input type="checkbox" data-inherit="${key}" ${mod.inherit ? "checked" : ""} ${mod.enabled ? "" : "disabled"} />
                  Dziedzicz domyślne JST (${formatJstList(profile.defaultJst)})
                </label>`
              : ""
          }
          <div>${checks}</div>
        </div>`;
    })
    .join("");

  wrap.innerHTML = defaultJstHtml + modulesHtml;

  wrap.querySelectorAll("[data-default-jst]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const id = cb.dataset.defaultJst;
      const set = new Set(state.resident.defaultJst);
      if (cb.checked) set.add(id);
      else set.delete(id);
      state.resident.defaultJst = Array.from(set);
      saveState();
      render();
    });
  });

  wrap.querySelectorAll("[data-mod-enabled]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const key = cb.dataset.modEnabled;
      profile.modules[key].enabled = cb.checked;
      saveState();
      render();
    });
  });

  wrap.querySelectorAll("[data-inherit]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const key = cb.dataset.inherit;
      profile.modules[key].inherit = cb.checked;
      if (!cb.checked && !profile.modules[key].jst.length) {
        profile.modules[key].jst = state.resident.defaultJst.slice();
      }
      saveState();
      render();
    });
  });

  wrap.querySelectorAll("[data-mod]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const { mod, jst } = cb.dataset;
      const set = new Set(profile.modules[mod].jst);
      if (cb.checked) set.add(jst);
      else set.delete(jst);
      profile.modules[mod].jst = Array.from(set);
      saveState();
      render();
    });
  });
}

function render() {
  renderEntries();
  renderConfig();
}

function bindEvents() {
  document.getElementById("viewResident")?.addEventListener("click", () => setView("resident"));
  document.getElementById("viewTourist")?.addEventListener("click", () => setView("tourist"));
  document.getElementById("btnGpsDetect")?.addEventListener("click", detectGps);

  document.getElementById("btnAcceptGps")?.addEventListener("click", () => {
    if (suggestedMatch) {
      if (suggestedMatch.outside) {
        state.tourist.outsideRegion = true;
        state.tourist.regionLabel = "Poza obsługiwanym regionem";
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

  document.querySelectorAll(".nav-inner button").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.getElementById("btnInfo")?.addEventListener("click", () => {
    switchTab(currentTab === "info" ? lastMainTab : "info");
  });

  document.getElementById("btnTheme")?.addEventListener("click", toggleTheme);

  document.getElementById("btnRefresh")?.addEventListener("click", async () => {
    setStatus("Odświeżam konfigurację…");
    await loadConfig();
    await loadBoundaries(true);
    setStatus(`Gotowe (${APP_VERSION})`);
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
  } catch {
    // użyj fallbacku
  }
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
  try {
    savedTheme = localStorage.getItem(THEME_KEY) || "light";
  } catch {
    savedTheme = "light";
  }
  applyTheme(savedTheme);
  syncViewButtons();
  bindEvents();
  registerServiceWorker();

  await Promise.all([loadConfig(), loadBoundaries()]);
  setStatus(`Gotowe (${APP_VERSION})`);
  render();
})();
