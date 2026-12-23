import fs from "node:fs/promises";
import path from "node:path";

const EVENTS_FILE = path.resolve("docs/data/events.json");
const MAX_DAYS_AHEAD = 120;
const MAX_PER_SOURCE = 15;
const MAX_TOTAL_EVENTS = 120;

const SOURCES = [
  { code: "EVT-MNR-MOK", jst: "MNR", category: "culture", place: "MOK Nowa Ruda", urls: ["https://mok.nowaruda.pl/", "https://mok.nowaruda.pl/wydarzenia/"] },
  { code: "EVT-MNR-CTS", jst: "MNR", category: "sport", place: "CTS Nowa Ruda", urls: ["https://cts-nowaruda.pl/"] },
  { code: "EVT-MKL-KOK", jst: "MKL", category: "culture", place: "Kłodzki Ośrodek Kultury", urls: ["https://kok-klodzko.pl/", "https://kok-klodzko.pl/wydarzenia/"] },
  { code: "EVT-MKL-MUZ", jst: "MKL", category: "culture", place: "Muzeum Ziemi Kłodzkiej", urls: ["https://muzeum.klodzko.pl/"] },
  { code: "EVT-MKL-TWI", jst: "MKL", category: "culture", place: "Twierdza Kłodzko", urls: ["https://twierdza.klodzko.pl/"] },
  { code: "EVT-MKL-OSIR", jst: "MKL", category: "sport", place: "OSiR Kłodzko", urls: ["https://osir.klodzko.pl/"] },
  { code: "EVT-POL-TZ", jst: "POL", category: "culture", place: "Teatr Zdrojowy Polanica-Zdrój", urls: ["https://teatrzdrojowy.pl/", "https://teatrzdrojowy.pl/wydarzenia/"] },
  { code: "EVT-DUS-MP", jst: "DUS", category: "culture", place: "Muzeum Papiernictwa Duszniki-Zdrój", urls: ["https://muzeumpapiernictwa.pl/"] },
  { code: "EVT-DUS-DOK", jst: "DUS", category: "culture", place: "Dusznicki Ośrodek Kultury", urls: ["https://dok.duszniki.pl/"] },
  { code: "EVT-KUD-KCK", jst: "KUD", category: "culture", place: "KCKiS Kudowa-Zdrój", urls: ["https://kckis.pl/"] },
  { code: "EVT-BYS-MGOK", jst: "BYS", category: "culture", place: "MGOK Bystrzyca Kłodzka", urls: ["https://mgok.bystrzycaklodzka.pl/"] },
  { code: "EVT-LAD-CKIR", jst: "LAD", category: "culture", place: "CKiR Lądek-Zdrój", urls: ["https://ckir.ladek.pl/"] },
  { code: "EVT-STR-CETIK", jst: "STR", category: "culture", place: "CETiK Stronie Śląskie", urls: ["https://cetik.stronie.pl/"] },
  { code: "EVT-RAD-GCK", jst: "RAD", category: "culture", place: "GCKSiT Radków", urls: ["https://gcksit.radkowklodzki.pl/"] },
  { code: "EVT-SZC-MOK", jst: "SZC", category: "culture", place: "MOK Szczytna", urls: ["https://mok.szczytna.pl/"] },
  { code: "EVT-MIE-MGOK", jst: "MIE", category: "culture", place: "MGOK Międzylesie", urls: ["https://mgok.miedzylesie.pl/"] }
];

const MONTHS_PL = {
  styczen: 1, stycznia: 1, sty: 1,
  luty: 2, lutego: 2, lut: 2,
  marzec: 3, marca: 3, mar: 3,
  kwiecien: 4, kwietnia: 4, kwi: 4,
  maj: 5, maja: 5,
  czerwiec: 6, czerwca: 6, cze: 6,
  lipiec: 7, lipca: 7, lip: 7,
  sierpien: 8, sierpnia: 8, sie: 8,
  wrzesien: 9, wrzesnia: 9, wrz: 9,
  pazdziernik: 10, pazdziernika: 10, paz: 10,
  listopad: 11, listopada: 11, lis: 11,
  grudzien: 12, grudnia: 12, gru: 12
};

const IGNORE_TITLE_RE =
  /^(czytaj\s+wi[eę]cej|wi[eę]cej|szczeg[oó][łl]y|zobacz(\s+wi[eę]cej|\s+wszystkie)?|strona\s+g[łl][oó]wna|kontakt|regulamin|polityka\s+prywatno[sś]ci|rodo|bip|deklaracja\s+dost[eę]pno[sś]ci|archiwum|kalendarz|wydarzenia|aktualno[sś]ci|galeria|o\s+nas|szukaj|menu|zamknij|wstecz|dalej|poprzedni|nast[eę]pny)$/i;

function foldPl(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l");
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;|&#039;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&ndash;|&#8211;/gi, "–")
    .replace(/&mdash;|&#8212;/gi, "—")
    .replace(/&#(\d+);/g, (_, n) => {
      const cp = Number(n);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    });
}

function stripTags(html) {
  return decodeHtml(String(html || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchHtml(url, timeoutMs = 11000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "pl-PL,pl;q=0.9"
      }
    });
    if (!res.ok) return { ok: false, status: res.status, url: res.url, text: "" };
    const text = await res.text();
    return { ok: true, status: res.status, url: res.url, text };
  } catch (err) {
    return { ok: false, status: 0, url, text: "", error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function makeIso(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 2025 || y > 2030 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function formatDateLabel(iso, timeStr = "") {
  const [y, m, d] = iso.split("-");
  return timeStr ? `${d}.${m}.${y} ${timeStr}` : `${d}.${m}.${y}`;
}

function extractDateFromText(text, refYear) {
  const raw = String(text || "");
  if (!raw) return null;

  const timeMatch = raw.match(/(?:godz\.?\s*|o\s+)?\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/i);
  const timeStr = timeMatch ? `${pad2(Number(timeMatch[1]))}:${timeMatch[2]}` : "";

  // 1. ISO YYYY-MM-DD
  const mIso = raw.match(/\b(202[5-9]|2030)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
  if (mIso) {
    const iso = makeIso(Number(mIso[1]), Number(mIso[2]), Number(mIso[3]));
    if (iso) return { iso, timeStr };
  }

  // 2. DD.MM.YYYY or DD-MM-YYYY
  const mDmy = raw.match(/\b(0?[1-9]|[12]\d|3[01])[.\-/](0?[1-9]|1[0-2])[.\-/](202[5-9]|2030)\b/);
  if (mDmy) {
    const iso = makeIso(Number(mDmy[3]), Number(mDmy[2]), Number(mDmy[1]));
    if (iso) return { iso, timeStr };
  }

  // 3. DD miesiac [YYYY]
  const folded = foldPl(raw);
  const mWord = folded.match(
    /\b(0?[1-9]|[12]\d|3[01])\s+(styczen|stycznia|sty|luty|lutego|lut|marzec|marca|mar|kwiecien|kwietnia|kwi|maj|maja|czerwiec|czerwca|cze|lipiec|lipca|lip|sierpien|sierpnia|sie|wrzesien|wrzesnia|wrz|pazdziernik|pazdziernika|paz|listopad|listopada|lis|grudzien|grudnia|gru)\.?(?:\s+(202[5-9]|2030))?\b/
  );
  if (mWord) {
    const d = Number(mWord[1]);
    const m = MONTHS_PL[mWord[2]];
    const y = mWord[3] ? Number(mWord[3]) : refYear;
    const iso = makeIso(y, m, d);
    if (iso) return { iso, timeStr };
  }

  return null;
}

function cleanTitle(raw) {
  let t = stripTags(raw)
    .replace(/\b(202[5-9]|2030)-\d{2}-\d{2}\b/g, " ")
    .replace(/\b\d{1,2}[.\-/]\d{1,2}[.\-/](202[5-9]|2030)\b/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—|:•]+|[\s\-–—|:•]+$/g, "")
    .trim();
  if (t.length > 140) t = `${t.slice(0, 137).replace(/[\s,;:-]+$/, "")}…`;
  return t;
}

function isValidTitle(title) {
  if (!title || title.length < 6) return false;
  if (IGNORE_TITLE_RE.test(title)) return false;
  if (/^\d[\d\s.:/\-–—]+$/.test(title)) return false;
  return true;
}

function toAbsoluteUrl(href, baseUrl) {
  if (!href || /^mailto:|^tel:|^javascript:|^#/i.test(href)) return "";
  try {
    const u = new URL(href, baseUrl);
    if (!/^https?:$/i.test(u.protocol)) return "";
    u.hash = "";
    return u.href;
  } catch {
    return "";
  }
}

function collectJsonLdNodes(obj, out = []) {
  if (!obj) return out;
  if (Array.isArray(obj)) {
    for (const item of obj) collectJsonLdNodes(item, out);
    return out;
  }
  if (typeof obj === "object") {
    const t = obj["@type"];
    const types = Array.isArray(t) ? t : [t];
    if (types.some((x) => typeof x === "string" && /Event$/i.test(x))) {
      out.push(obj);
    }
    if (Array.isArray(obj["@graph"])) collectJsonLdNodes(obj["@graph"], out);
  }
  return out;
}

function parseJsonLdEvents(html, baseUrl, source, refYear) {
  const results = [];
  const scripts = String(html || "").matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );

  for (const m of scripts) {
    let parsed;
    try {
      parsed = JSON.parse(m[1].trim());
    } catch {
      continue;
    }

    const nodes = collectJsonLdNodes(parsed);
    for (const ev of nodes) {
      const title = cleanTitle(ev.name || ev.headline || "");
      if (!isValidTitle(title)) continue;

      const startRaw = String(ev.startDate || "");
      const dateInfo = extractDateFromText(startRaw, refYear);
      if (!dateInfo) continue;

      const locName =
        typeof ev.location === "string"
          ? ev.location
          : ev.location?.name || source.place;
      const url = toAbsoluteUrl(ev.url || "", baseUrl) || baseUrl;

      results.push({
        jst: source.jst,
        iso: dateInfo.iso,
        date: formatDateLabel(dateInfo.iso, dateInfo.timeStr),
        title,
        place: stripTags(locName) || source.place,
        category: source.category,
        url
      });
    }
  }
  return results;
}

function parseHtmlBlockEvents(html, baseUrl, source, refYear) {
  const results = [];
  const cleaned = String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ");

  const blocks = Array.from(
    cleaned.matchAll(/<(article|li|div)\b[^>]*(?:event|wydarzen|imprez|koncert|spektakl|post|tribe|mec|kalendarz)[^>]*>([\s\S]{30,2200}?)<\/\1>/gi)
  );

  for (const b of blocks) {
    const snippet = b[2];
    const timeAttr = snippet.match(/<time\b[^>]*datetime=["']([^"']+)["']/i)?.[1] || "";
    const text = stripTags(snippet);
    const dateInfo = extractDateFromText(timeAttr, refYear) || extractDateFromText(text, refYear);
    if (!dateInfo) continue;

    const headingMatch = snippet.match(/<h[1-5]\b[^>]*>([\s\S]*?)<\/h[1-5]>/i);
    const linkMatch =
      (headingMatch && headingMatch[1].match(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/i)) ||
      snippet.match(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/i);

    const rawTitle = headingMatch ? headingMatch[1] : (linkMatch ? linkMatch[2] : "");
    const title = cleanTitle(rawTitle);
    if (!isValidTitle(title)) continue;

    const url = toAbsoluteUrl(linkMatch?.[1] || "", baseUrl) || baseUrl;

    results.push({
      jst: source.jst,
      iso: dateInfo.iso,
      date: formatDateLabel(dateInfo.iso, dateInfo.timeStr),
      title,
      place: source.place,
      category: source.category,
      url
    });
  }

  return results;
}

function makeEventId(ev) {
  const slug = foldPl(ev.title)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 36);
  return `${ev.jst.toLowerCase()}-${ev.iso}-${slug || "wydarzenie"}`;
}

async function main() {
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const maxDate = new Date(now.getTime() + MAX_DAYS_AHEAD * 24 * 60 * 60 * 1000);
  const maxIso = `${maxDate.getFullYear()}-${pad2(maxDate.getMonth() + 1)}-${pad2(maxDate.getDate())}`;
  const refYear = now.getFullYear();

  const allCollected = [];
  let okSources = 0;

  for (const src of SOURCES) {
    let srcEvents = [];
    let hadSuccessPage = false;

    for (const url of src.urls) {
      const page = await fetchHtml(url);
      if (!page.ok) {
        console.warn(`[EVENTS][WARN] ${src.code} (${url}): HTTP ${page.status || page.error}`);
        continue;
      }
      hadSuccessPage = true;

      const ldEvents = parseJsonLdEvents(page.text, page.url, src, refYear);
      const htmlEvents = ldEvents.length ? [] : parseHtmlBlockEvents(page.text, page.url, src, refYear);
      srcEvents.push(...ldEvents, ...htmlEvents);

      if (srcEvents.length >= MAX_PER_SOURCE) break;
      await new Promise((r) => setTimeout(r, 150));
    }

    const validUpcoming = srcEvents
      .filter((e) => e.iso >= todayIso && e.iso <= maxIso)
      .slice(0, MAX_PER_SOURCE);

    if (hadSuccessPage) okSources++;
    console.log(`[EVENTS][INFO] ${src.code}: nadchodzace=${validUpcoming.length}`);
    allCollected.push(...validUpcoming);
  }

  // Deduplikacja
  const dedupMap = new Map();
  for (const ev of allCollected) {
    const key = `${ev.jst}|${ev.iso}|${foldPl(ev.title).replace(/[^a-z0-9]+/g, "").slice(0, 48)}`;
    if (!dedupMap.has(key)) {
      dedupMap.set(key, {
        id: makeEventId(ev),
        ...ev
      });
    }
  }

  const finalEvents = Array.from(dedupMap.values())
    .sort((a, b) => {
      if (a.iso !== b.iso) return a.iso.localeCompare(b.iso);
      return a.title.localeCompare(b.title, "pl");
    })
    .slice(0, MAX_TOTAL_EVENTS);

  const payload = {
    updatedAt: todayIso,
    events: finalEvents
  };

  await fs.writeFile(EVENTS_FILE, JSON.stringify(payload, null, 2) + "\n", "utf8");
  console.log(
    `[EVENTS][OK] Zapisano events.json: zrodla_ok=${okSources}/${SOURCES.length}, wydarzenia=${finalEvents.length}`
  );
}

main().catch((err) => {
  console.error("[EVENTS][FATAL]", err);
  process.exit(1);
});
