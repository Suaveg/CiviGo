import fs from "node:fs";
import crypto from "node:crypto";

const API_URL = process.env.LOCALWATCH_API_URL; // np. https://localwatch-api.suaveg12.workers.dev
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

const alertsData = readJson("docs/data/alerts.json", { alerts: [] });
const eventsData = readJson("docs/data/events.json", { events: [] });
const state = readJson(STATE_PATH, { sentIds: {} });

const candidates = [];

// 1. Alerty (IMGW / Hydro / GIOŚ / awarie / drogi)
for (const a of alertsData.alerts || []) {
  const category = a.category || a.type || "air";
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

// 2. Nadchodzące sesje / wydarzenia (np. w oknie <= 24h)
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

console.log(`Kandydatów: ${candidates.length}, do wysyłki: ${toSend.length}`);

for (const item of toSend) {
  const payload = {
    env: item.env,
    category: item.category,
    regionId: item.regionId || undefined,
    title: item.title,
    body: item.body,
    url: item.url,
    renotify: item.urgent,
    force: false,
  };

  if (DRY_RUN) {
    console.log("[DRY-RUN]", JSON.stringify(payload));
    continue;
  }

  const res = await fetch(`${API_URL.replace(/\/+$/, "")}/push/send`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${ADMIN_KEY}`,
    },
    body: JSON.stringify(payload),
  });

  const text = await res.text();
  console.log(`POST /push/send [${item.id}] -> ${res.status}: ${text}`);

  if (res.ok) {
    state.sentIds[item.id] = new Date().toISOString();
  }
}

// Przytnij historię ID (np. do 500 ostatnich wpisów)
const entries = Object.entries(state.sentIds);
if (entries.length > 500) {
  state.sentIds = Object.fromEntries(entries.slice(-500));
}

fs.mkdirSync(".cache", { recursive: true });
fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
