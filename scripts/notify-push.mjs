import fs from "node:fs";
import crypto from "node:crypto";

const API_URL = process.env.LOCALWATCH_API_URL;
const ADMIN_KEY = process.env.LOCALWATCH_ADMIN_KEY;
const ENV_NAME = process.env.PUSH_ENV || "prod";
const DRY_RUN = process.argv.includes("--dry-run");
const STATE_PATH = process.env.PUSH_STATE_PATH || ".cache/push-state.json";

if (!API_URL || (!ADMIN_KEY && !DRY_RUN)) {
  console.error("Brak LOCALWATCH_API_URL lub LOCALWATCH_ADMIN_KEY.");
  process.exit(1);
}

const readJson = (p, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
};

const hashItem = (obj) =>
  crypto.createHash("sha256").update(JSON.stringify(obj)).digest("hex").slice(0, 16);

const alertsData = readJson("docs/data/alerts.json", { conditions: { air: [] }, alerts: [] });
const eventsData = readJson("docs/data/events.json", { events: [] });
const state = readJson(STATE_PATH, { sentIds: {} });

const candidates = [];

// 1. Jakość powietrza GIOŚ (conditions.air[]) — wysyłka tylko przy progach / pogorszeniu
const AIR_ALERT_INDEXES = new Set([
  "umiarkowany",
  "dostateczny",
  "zły",
  "zly",
  "bardzo zły",
  "bardzo zly",
]);

for (const st of alertsData.conditions?.air || []) {
  const idxNorm = String(st.index || "").trim().toLowerCase();
  const pm10 = Number(st.pm10);
  const pm25 = Number(st.pm25);
  const isAlert =
    AIR_ALERT_INDEXES.has(idxNorm) ||
    (Number.isFinite(pm10) && pm10 >= 50) ||
    (Number.isFinite(pm25) && pm25 >= 25);

  if (!isAlert) continue;

  const scopes = Array.isArray(st.scope) ? st.scope : [];
  const id = `air:${st.id}:${st.measuredAt || ""}`;
  const isUrgent =
    idxNorm.includes("zły") ||
    idxNorm.includes("zly") ||
    (Number.isFinite(pm25) && pm25 >= 50);

  candidates.push({
    id,
    env: ENV_NAME,
    category: "air",
    regionId: scopes[0] || "",
    title: `Powietrze (${st.index}): ${st.city || st.station}`,
    body: `PM10: ${st.pm10 ?? "?"} µg/m³, PM2.5: ${st.pm25 ?? "?"} µg/m³ (${st.station})`.slice(0, 180),
    url: st.sourceUrl || "https://powietrze.gios.gov.pl/",
    urgent: isUrgent,
  });
}

// 2. Opcjonalne alerty płaskie (jeśli występują w alerts.json)
for (const a of alertsData.alerts || []) {
  const category = a.category || a.type || "weather";
  const regionId = a.regionId || a.region || "";
  const id = `alert:${category}:${a.id || hashItem({ t: a.title, l: a.level, r: regionId })}`;
  candidates.push({
    id,
    env: ENV_NAME,
    category,
    regionId,
    title: a.title || "Alerty LocalWatch",
    body: (a.summary || a.description || "Nowy komunikat w regionie.").slice(0, 180),
    url: a.url || "https://localwatch-cqr.pages.dev/",
    urgent: ["high", "extreme", "red", "orange"].includes(String(a.level || "").toLowerCase()),
  });
}

// 3. Nadchodzące sesje / wydarzenia (w oknie <= SESSION_LEAD_HOURS)
const now = Date.now();
const horizonMs = Number(process.env.SESSION_LEAD_HOURS || 24) * 3600 * 1000;
for (const ev of eventsData.events || []) {
  const startMs = Date.parse(ev.start || ev.date || "");
  if (!Number.isFinite(startMs)) continue;
  const diff = startMs - now;
  if (diff > 0 && diff <= horizonMs) {
    const id = `session:${ev.id || hashItem({ t: ev.title, s: ev.start, g: ev.gmina })}`;
    candidates.push({
      id,
      env: ENV_NAME,
      category: "sessions",
      regionId: ev.gminaId || "",
      title: `Sesja / wydarzenie: ${ev.title || "Wkrótce"}`,
      body: `${ev.gmina || "Powiat Kłodzki"} • ${new Date(startMs).toLocaleString("pl-PL")}`.slice(0, 180),
      url: ev.url || "https://localwatch-cqr.pages.dev/",
      urgent: false,
    });
  }
}

const toSend = candidates.filter((c) => !state.sentIds[c.id]);
const toSend = ENV_NAME === "dev"
  ? candidates
  : candidates.filter((c) => !state.sentIds[c.id]);

console.log(`Kandydatów: ${candidates.length}, do wysyłki: ${toSend.length}`);

if (toSend.length > 0) {
  const payload = {
    env: ENV_NAME,
    regionId: "klodzki",
    force: false,
    alerts: toSend.slice(0, 20).map((item) => ({
      key: item.id,
      category: item.category,
      jst: item.regionId ? [item.regionId] : ["ALL"],
      title: item.title,
      body: item.body,
      url: item.url,
      urgent: item.urgent,
    })),
  };

  if (DRY_RUN) {
    console.log("[DRY-RUN]", JSON.stringify(payload, null, 2));
  } else {
    const cleanKey = String(ADMIN_KEY || "").trim();
    const res = await fetch(`${API_URL.replace(/\/+$/, "")}/push/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${cleanKey}`,
        "X-Admin-Key": cleanKey,
      },
      body: JSON.stringify(payload),
    });

    const text = await res.text();
    console.log(`POST /push/send -> ${res.status}: ${text}`);

    if (res.ok) {
      const nowIso = new Date().toISOString();
      for (const item of toSend.slice(0, 20)) {
        state.sentIds[item.id] = nowIso;
      }
    }
  }
}

const entries = Object.entries(state.sentIds);
if (entries.length > 500) {
  state.sentIds = Object.fromEntries(entries.slice(-500));
}

fs.mkdirSync(".cache", { recursive: true });
fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));

fs.mkdirSync(".cache", { recursive: true });
fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
