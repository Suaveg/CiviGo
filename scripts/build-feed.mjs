import fs from "node:fs";
import path from "node:path";

const FEED_PATH = path.resolve("docs/data/feed-full.json");
const raw = JSON.parse(fs.readFileSync(FEED_PATH, "utf8"));

const items = Array.isArray(raw.items) ? raw.items : [];
const existingEvents = Array.isArray(raw.events) ? raw.events : [];

const meetingRegex = /(sesj|posiedzeni|komisj|obrad|zawiadomienie o sesji)/i;

const seen = new Set(
  existingEvents.map((ev) => ev.id || ev.u || `${ev.s}|${ev.t}|${ev.d}`)
);

const mergedEvents = [...existingEvents];

for (const it of items) {
  const title = String(it.t || "");
  if (!meetingRegex.test(title)) continue;

  const key = it.id || it.u || `${it.s}|${it.t}|${it.d}`;
  if (seen.has(key)) continue;

  seen.add(key);
  mergedEvents.push({
    id: it.id,
    s: it.s,
    k: /komisj/i.test(title) ? "K" : "S",
    d: it.d,
    t: it.t,
    u: it.u
  });
}

const now = new Date();
const pad = (n) => String(n).padStart(2, "0");
const updatedLabel = `${pad(now.getUTCDate())}.${pad(now.getUTCMonth() + 1)}.${now.getUTCFullYear()} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())} UTC`;

const nextFeed = {
  ...raw,
  ts: Math.floor(Date.now() / 1000),
  updated_label: updatedLabel,
  items,
  events: mergedEvents
};

fs.writeFileSync(FEED_PATH, JSON.stringify(nextFeed, null, 2) + "\n", "utf8");
console.log(`items=${items.length}, events=${mergedEvents.length}`);
