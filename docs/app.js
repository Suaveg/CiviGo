const STORAGE_KEY = "civigo_prefs_v2";
const defaultState = {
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
    modules: {
      entries: { enabled: false, inherit: false, jst: [] },
      events:  { enabled: true,  inherit: false, jst: ["MNR"] },
      roads:   { enabled: true,  inherit: false, jst: ["MNR"] },
      alerts:  { enabled: true,  inherit: false, jst: ["MNR"] }
    }
  }
};

let config = { jst: [] };
let state = loadState();
let suggestedJst = null;
let lastMainTab = "entries";
let currentTab = "entries";

function loadState() {
  try { return Object.assign({}, defaultState, JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}")); }
  catch { return structuredClone(defaultState); }
}
function saveState() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }

function getEffectiveJst(moduleKey) {
  if (state.activeView === "tourist") {
    const m = state.tourist.modules[moduleKey];
    if (!m || !m.enabled) return [];
    return m.jst.length ? m.jst : [state.tourist.currentJst];
  }
  const m = state.resident.modules[moduleKey];
  if (!m || !m.enabled) return [];
  return m.inherit ? state.resident.defaultJst : m.jst;
}

function setView(view) {
  state.activeView = view;
  saveState();
  document.getElementById("viewResident").classList.toggle("active", view === "resident");
  document.getElementById("viewTourist").classList.toggle("active", view === "tourist");
  render();
}

function switchTab(tab) {
  if (tab !== "info") lastMainTab = tab;
  currentTab = tab;
  document.querySelectorAll(".nav-inner button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  document.getElementById("btnInfo").classList.toggle("active", tab === "info");
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tab}`));
}

function renderConfig() {
  const wrap = document.getElementById("configModules");
  const isResident = state.activeView === "resident";
  const profile = isResident ? state.resident : state.tourist;
  const labels = { entries: "Wpisy (BIP/eSesja)", events: "Terminarz", roads: "Drogi i ZUD", alerts: "Alerty" };

  wrap.innerHTML = Object.keys(labels).map((key) => {
    const mod = profile.modules[key];
    const activeList = getEffectiveJst(key);
    const jstChecks = config.jst.map((j) => {
      const checked = mod.inherit ? profile.defaultJst.includes(j.id) : mod.jst.includes(j.id);
      const disabled = isResident && mod.inherit;
      return `<label style="margin-right:10px;opacity:${disabled ? .6 : 1}">
        <input type="checkbox" data-mod="${key}" data-jst="${j.id}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""}/> ${j.short}
      </label>`;
    }).join("");

    return `
      <div class="card" style="padding:12px">
        <div class="toggle-row" style="border:none;padding:0 0 8px">
          <strong>${labels[key]}</strong>
          <small>Aktywne: ${activeList.join(", ") || "brak"}</small>
        </div>
        ${isResident ? `<label style="display:block;margin-bottom:8px">
          <input type="checkbox" data-inherit="${key}" ${mod.inherit ? "checked" : ""}/> Dziedzicz domyślne JST (${profile.defaultJst.join(", ") || "brak"})
        </label>` : ""}
        <div>${jstChecks}</div>
      </div>`;
  }).join("");

  wrap.querySelectorAll("[data-inherit]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const key = cb.dataset.inherit;
      profile.modules[key].inherit = cb.checked;
      if (!cb.checked && !profile.modules[key].jst.length) profile.modules[key].jst = [...profile.defaultJst];
      saveState(); renderConfig(); renderEntriesHeader();
    });
  });

  wrap.querySelectorAll("[data-mod]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const { mod, jst } = cb.dataset;
      const set = new Set(profile.modules[mod].jst);
      cb.checked ? set.add(jst) : set.delete(jst);
      profile.modules[mod].jst = Array.from(set);
      saveState(); renderConfig(); renderEntriesHeader();
    });
  });
}

function renderEntriesHeader() {
  const isTourist = state.activeView === "tourist";
  document.getElementById("entriesHeading").textContent = isTourist ? "Komunikaty dla turysty" : "Wpisy i komunikaty";
  const list = getEffectiveJst(isTourist ? "events" : "entries");
  document.getElementById("entriesScope").textContent =
    `Tryb: ${isTourist ? "Turysta" : "Mieszkaniec"} • Aktywne JST: ${list.join(", ") || "wyłączone"}`;
  document.getElementById("entriesList").innerHTML =
    `<p class="section-sub">Gotowy szkielet — tu podepniemy <code>feed-full.json</code> z automatów.</p>`;
}

function render() {
  renderEntriesHeader();
  renderConfig();
}

function detectGps() {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition((pos) => {
    const { latitude: lat, longitude: lon } = pos.coords;
    // Prosty test dla okolic Nowej Rudy (docelowo zastąpimy wielokątami z boundaries.geojson)
    const nearNr = lat > 50.52 && lat < 50.64 && lon > 16.40 && lon < 16.58;
    const candidate = nearNr ? "MNR" : "POZA_REGIONEM";
    const home = state.resident.defaultJst;
    if (state.activeView === "resident" && candidate !== "POZA_REGIONEM" && !home.includes(candidate)) {
      suggestedJst = candidate;
      document.getElementById("gpsSuggestTitle").textContent = `Wykryto: ${candidate}`;
      document.getElementById("gpsSuggestSub").textContent = "Chcesz przełączyć na widok Turysty dla tej gminy?";
      document.getElementById("gpsSuggestBanner").classList.remove("hidden");
    }
  }, () => {}, { enableHighAccuracy: false, timeout: 6000 });
}

document.getElementById("viewResident").addEventListener("click", () => setView("resident"));
document.getElementById("viewTourist").addEventListener("click", () => setView("tourist"));
document.getElementById("btnGpsDetect").addEventListener("click", detectGps);
document.getElementById("btnAcceptGps").addEventListener("click", () => {
  if (suggestedJst) state.tourist.currentJst = suggestedJst;
  document.getElementById("gpsSuggestBanner").classList.add("hidden");
  setView("tourist");
});
document.getElementById("btnDismissGps").addEventListener("click", () => {
  document.getElementById("gpsSuggestBanner").classList.add("hidden");
});
document.querySelectorAll(".nav-inner button").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
document.getElementById("btnInfo").addEventListener("click", () => switchTab(currentTab === "info" ? lastMainTab : "info"));
document.getElementById("btnTheme").addEventListener("click", () => {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
});
document.getElementById("btnRefresh").addEventListener("click", () => {
  document.getElementById("lastUpdated").textContent = "Sprawdzono przed chwilą";
});

(async function init() {
  try {
    const r = await fetch("./data/config.json?v=200");
    config = await r.json();
  } catch {
    config = { jst: [{ id: "MNR", short: "M. Nowa Ruda" }, { id: "GNR", short: "Gm. Nowa Ruda" }, { id: "RAD", short: "Radków" }, { id: "PKL", short: "Pow. Kłodzki" }] };
  }
  document.getElementById("viewResident").classList.toggle("active", state.activeView === "resident");
  document.getElementById("viewTourist").classList.toggle("active", state.activeView === "tourist");
  document.getElementById("lastUpdated").textContent = "Gotowe (v2.0.0 beta)";
  render();
})();
