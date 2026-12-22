import fs from "node:fs";
import path from "node:path";

const FEED_PATH = path.resolve("docs/data/feed-full.json");
const raw = JSON.parse(fs.readFileSync(FEED_PATH, "utf8"));

const sources = Array.isArray(raw.sources) ? raw.sources : [];
const prevItems = Array.isArray(raw.items) ? raw.items : [];
const prevEvents = Array.isArray(raw.events) ? raw.events : [];

const MONTHS_PL = {
  stycznia: 1, lutego: 2, marca: 3, kwietnia: 4, maja: 5, czerwca: 6,
  lipca: 7, sierpnia: 8, września: 9, wrzesnia: 9, października: 10,
  pazdziernika: 10, listopada: 11, grudnia: 12
};

const MEETING_REGEX = /(sesj|posiedzeni|komisj|obrad|zawiadomienie o sesji)/i;
const IGNORE_TITLE_REGEX = /^(strona główna|menu|kontakt|szukaj|wyszukaj|więcej|czytaj więcej.*|przejdź do.*|archiwum|mapa strony|mapa serwisu|deklaracja dostępności|polityka prywatności|bip|esesja|zaloguj|logowanie|powrót|dalej|poprzednia|następna|klauzula informacyjna.*|regulamin organizacyjny|zintegrowany system zarządzania|rejestry, ewidencje i archiwa|badanie satysfakcji klientów|statut .*|zarządzenia starosty|redakcja bip|instrukcja korzystania.*|dane kontaktowe|kierownictwo urzędu|godziny pracy urzędu|\(?\+?\d[\d\s()-]{6,}\)?|\d+)$/i;

function pad(n) {
  return String(n).padStart(2, "0");
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(html) {
  return decodeHtml(String(html || "").replace(/<[^>]+>/g, " "));
}

function stripChromeSections(html) {
  return String(html || "")
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, " ");
}

function resolveUrl(href, baseUrl) {
  try {
    const clean = String(href || "").trim();
    if (
      !clean ||
      clean.startsWith("#") ||
      /^(javascript|mailto|tel):/i.test(clean)
    ) {
      return "";
    }
    return new URL(clean, baseUrl).href;
  } catch {
    return "";
  }
}

function hasFullYearDate(str) {
  return /\b20\d{2}\b/.test(String(str || ""));
}

function parseDateFromText(text) {
  const s = String(text || "");
  let year = 0, month = 0, day = 0;

  let m = s.match(/\b(20\d{2})[-./](\d{1,2})[-./](\d{1,2})\b/);
  if (m) {
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
  } else {
    m = s.match(/\b(\d{1,2})[.-](\d{1,2})[.-](20\d{2})\b/);
    if (m) {
      day = Number(m[1]);
      month = Number(m[2]);
      year = Number(m[3]);
    } else {
      m = s.match(/\b(\d{1,2})\s+(stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|wrze[śs]nia|pa[źz]dziernika|listopada|grudnia)\s+(20\d{2})\b/i);
      if (m) {
        day = Number(m[1]);
        month = MONTHS_PL[m[2].toLowerCase()] || 0;
        year = Number(m[3]);
      }
    }
  }

  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;

  let time = "";
  const tm = s.match(/(?:godz\.?\s*|o\s+|,\s*|\s)\b([01]?\d|2[0-3]):([0-5]\d)\b/i);
  if (tm) {
    time = `${pad(tm[1])}:${tm[2]}`;
  }

  const iso = `${year}-${pad(month)}-${pad(day)}`;
  const label = time ? `${pad(day)}.${pad(month)}.${year} ${time}` : `${pad(day)}.${pad(month)}.${year}`;
  const sortKey = `${iso}T${time || "00:00"}`;

  return { iso, label, sortKey, time };
}

function extractMetryczkaDate(html) {
  const plain = stripTags(html);
  const labels = [
    /Udostępniono\s*:?\s*([^\n]{0,80})/i,
    /Data udostępnienia\s*:?\s*([^\n]{0,80})/i,
    /Data publikacji\s*:?\s*([^\n]{0,80})/i,
    /Opublikowano\s*:?\s*([^\n]{0,80})/i,
    /Data wprowadzenia\s*:?\s*([^\n]{0,80})/i,
    /Wytworzono\s*:?\s*([^\n]{0,80})/i
  ];

  for (const rx of labels) {
    const m = plain.match(rx);
    if (m && m[1]) {
      const parsed = parseDateFromText(m[1]);
      if (parsed) return parsed;
    }
  }

  const timeTag = String(html || "").match(/<time\b[^>]*datetime=["']([^"']+)["'][^>]*>/i);
  if (timeTag && timeTag[1]) {
    const parsed = parseDateFromText(timeTag[1]);
    if (parsed) return parsed;
  }

  return null;
}

async function fetchHtml(url, timeoutMs = 12000) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; LocalWatchBot/1.0; +https://suaveg.github.io/LocalWatch/)",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "pl-PL,pl;q=0.9"
    },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) return null;
  const ct = String(res.headers.get("content-type") || "").toLowerCase();
  if (ct && !ct.includes("html") && !ct.includes("xml") && !ct.includes("text")) return null;
  return await res.text();
}

function extractItemsFromHtml(rawHtml, source) {
  const html = stripChromeSections(rawHtml);
  const results = [];
  const seenUrls = new Set();
  const baseUrl = source.url;
  const isPowiatKlodzki = /bip\.powiat\.klodzko\.pl/i.test(baseUrl);

  const anchorRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = anchorRegex.exec(html)) !== null) {
    const rawHref = match[1];
    const title = stripTags(match[2]);

    if (!title || title.length < 10 || title.length > 260) continue;
    if (IGNORE_TITLE_REGEX.test(title)) continue;

    const url = resolveUrl(rawHref, baseUrl);
    if (!url || seenUrls.has(url)) continue;

    const mode = String(source.mode || "").toLowerCase();
    if (mode === "biuletyn_net") {
      if (!/[?&](id|aid|cid)=/i.test(url) && !/\.pdf(\?|$)/i.test(url)) continue;
      if (/cid=19&bsc=N$/i.test(url)) continue;
    } else if (mode === "esesja") {
      if (!/(posiedzeni|sesj|uchwal|transmisj|glosowani|rada|komisj|interpelacj|dokument)/i.test(url + " " + title)) {
        continue;
      }
    } else if (isPowiatKlodzki) {
      if (!/bip\.powiat\.klodzko\.pl\/\d{4,}\//i.test(url)) continue;
    } else {
      if (/(\/kontakt|\/dane-kontaktowe|\/kierownictwo|\/godziny-pracy|\/polityka|\/deklaracja|\/mapa-strony|\/mapa-serwisu|\/redakcja|\/instrukcja|\/pomoc)/i.test(url)) {
        continue;
      }
    }

    const startIdx = Math.max(0, match.index - 220);
    const endIdx = Math.min(html.length, anchorRegex.lastIndex + 220);
    const contextText = stripTags(html.slice(startIdx, endIdx));

    const parsedDate = parseDateFromText(contextText);

    seenUrls.add(url);
    results.push({
      id: `${source.code}-${Buffer.from(url).toString("base64url").slice(0, 16)}`,
      s: source.code,
      d: parsedDate ? parsedDate.label : "",
      iso: parsedDate ? parsedDate.iso : "",
      t: title,
      u: url
    });

    if (results.length >= 40) break;
  }

  return results;
}

async function fetchSource(source) {
  if (!source?.url) return null;
  try {
    const html = await fetchHtml(source.url, 15000);
    if (!html) {
      console.warn(`[WARN] ${source.code}: brak HTML`);
      return null;
    }
    const extracted = extractItemsFromHtml(html, source);
    console.log(`[OK] ${source.code}: pobrano ${extracted.length} wpisów`);
    return extracted;
  } catch (err) {
    console.warn(`[WARN] ${source.code}: ${err.message}`);
    return null;
  }
}

async function enrichMissingDates(items, cachedByUrl) {
  const MAX_PER_SOURCE = 20;
  const perSourceCount = new Map();
  const toFetch = [];

  for (const it of items) {
    const cached = cachedByUrl.get(it.u);
    if (!hasFullYearDate(it.d) && cached && hasFullYearDate(cached.d)) {
      it.d = cached.d;
      it.iso = cached.iso || parseDateFromText(cached.d)?.iso || "";
      continue;
    }

    if (!hasFullYearDate(it.d)) {
      const cnt = perSourceCount.get(it.s) || 0;
      if (it.u && !/\.pdf(\?|$)/i.test(it.u) && cnt < MAX_PER_SOURCE) {
        perSourceCount.set(it.s, cnt + 1);
        toFetch.push(it);
      } else {
        it.d = "";
        it.iso = "";
      }
    }
  }

  const CONCURRENCY = 5;
  for (let i = 0; i < toFetch.length; i += CONCURRENCY) {
    const batch = toFetch.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (it) => {
        try {
          const html = await fetchHtml(it.u, 8000);
          const mDate = html ? extractMetryczkaDate(html) : null;
          if (mDate) {
            it.d = mDate.label;
            it.iso = mDate.iso;
          } else {
            it.d = "";
            it.iso = "";
          }
        } catch {
          it.d = "";
          it.iso = "";
        }
      })
    );
  }

  console.log(`[INFO] Sprawdzono metryczki dla ${toFetch.length} podstron`);
}

function buildEvents(items, existingEvents) {
  const seen = new Set();
  const merged = [];

  const pushEvent = (ev) => {
    const title = String(ev.t || "").trim();
    if (!title) return;
    const key = ev.u || ev.id || `${ev.s}|${title}`;
    if (seen.has(key)) return;
    seen.add(key);

    const fromTitle = parseDateFromText(title);
    const fromField = parseDateFromText(ev.d);
    const best = fromTitle || fromField;

    merged.push({
      id: ev.id || `${ev.s}-ev-${merged.length}`,
      s: ev.s,
      k: /komisj/i.test(title) ? "K" : "S",
      d: best ? best.label : (ev.d || ""),
      iso: best ? best.iso : (ev.iso || ""),
      sortKey: best ? best.sortKey : "9999-12-31T00:00",
      t: title,
      u: ev.u || ""
    });
  };

  for (const ev of existingEvents) {
    pushEvent(ev);
  }

  for (const it of items) {
    if (MEETING_REGEX.test(String(it.t || ""))) {
      pushEvent(it);
    }
  }

  merged.sort((a, b) => String(a.sortKey).localeCompare(String(b.sortKey)));
  return merged.map(({ sortKey, ...rest }) => rest);
}

async function main() {
  const cachedByUrl = new Map();
  for (const oldIt of prevItems) {
    if (oldIt?.u && hasFullYearDate(oldIt.d)) {
      cachedByUrl.set(oldIt.u, oldIt);
    }
  }

  const fetchedBySource = new Map();
  for (const src of sources) {
    const list = await fetchSource(src);
    if (Array.isArray(list) && list.length > 0) {
      fetchedBySource.set(src.code, list);
    }
  }

  const combinedItems = [];
  const seenItemKeys = new Set();

  for (const [, list] of fetchedBySource) {
    for (const it of list) {
      const key = it.u || it.id;
      if (seenItemKeys.has(key)) continue;
      seenItemKeys.add(key);
      combinedItems.push(it);
    }
  }

  for (const oldIt of prevItems) {
    const key = oldIt.u || oldIt.id;
    if (seenItemKeys.has(key)) continue;
    if (!fetchedBySource.has(oldIt.s)) {
      seenItemKeys.add(key);
      combinedItems.push({ ...oldIt });
    }
  }

  await enrichMissingDates(combinedItems, cachedByUrl);

  combinedItems.sort((a, b) => {
    const da = a.iso || parseDateFromText(a.d)?.iso || "0000-00-00";
    const db = b.iso || parseDateFromText(b.d)?.iso || "0000-00-00";
    return db.localeCompare(da);
  });

  const finalItems = combinedItems.slice(0, 250);
  const finalEvents = buildEvents(finalItems, prevEvents);

  const now = new Date();
  const plParts = new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(now);

  const part = (type) => plParts.find((p) => p.type === type)?.value || "00";
  const updatedLabel = `${part("day")}.${part("month")}.${part("year")} ${part("hour")}:${part("minute")}`;

  const nextFeed = {
    ...raw,
    ts: Math.floor(Date.now() / 1000),
    updated_label: updatedLabel,
    sources,
    items: finalItems,
    events: finalEvents
  };

  fs.writeFileSync(FEED_PATH, JSON.stringify(nextFeed, null, 2) + "\n", "utf8");
  console.log(`Zapisano feed-full.json: items=${finalItems.length}, events=${finalEvents.length}, updated=${updatedLabel}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
