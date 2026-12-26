import fs from "node:fs/promises";
import path from "node:path";
import { resolveRegion } from "./lib/regions.mjs";

const REGION = resolveRegion();
const EVENTS_FILE = REGION.dataPath("events.json");
const MAX_DAYS_AHEAD = 120;
const MAX_PER_SOURCE = 15;
const MAX_TOTAL_EVENTS = 150;

const SOURCES = [
  { code: "EVT-MNR-MOK", jst: "MNR", category: "culture", place: "MOK Nowa Ruda", urls: ["https://mok.nowaruda.pl/"] },
  { code: "EVT-MNR-CTS", jst: "MNR", category: "sport", place: "CTS Nowa Ruda", urls: ["https://cts.nowaruda.pl/"] },
  { code: "EVT-GNR-CK", jst: "GNR", category: "culture", place: "Centrum Kultury Gminy Nowa Ruda", urls: ["https://ckgnr.pl/"] },
  { code: "EVT-MKL-KOK", jst: "MKL", category: "culture", place: "Kłodzki Ośrodek Kultury", urls: ["https://kok-klodzko.pl/"] },
  { code: "EVT-MKL-MUZ", jst: "MKL", category: "culture", place: "Muzeum Ziemi Kłodzkiej", urls: ["https://muzeum.klodzko.pl/"] },
  { code: "EVT-MKL-TWI", jst: "MKL", category: "culture", place: "Twierdza Kłodzko", urls: ["https://twierdza.klodzko.pl/"] },
  { code: "EVT-MKL-OSIR", jst: "MKL", category: "sport", place: "OSiR Kłodzko", urls: ["https://osirklodzko.pl/"] },
  { code: "EVT-GKL-OKSIR", jst: "GKL", category: "culture", place: "OKSiR Gminy Kłodzko", urls: ["https://oksirgk.pl/"] },
  { code: "EVT-POL-TZ", jst: "POL", category: "culture", place: "Teatr Zdrojowy Polanica-Zdrój", urls: ["https://teatr.polanica.pl/"] },
  { code: "EVT-DUS-MP", jst: "DUS", category: "culture", place: "Muzeum Papiernictwa Duszniki-Zdrój", urls: ["https://muzeumpapiernictwa.pl/"] },
  { code: "EVT-DUS-MOKIS", jst: "DUS", category: "culture", place: "MOKiS / DOK Duszniki-Zdrój", urls: ["https://dok.duszniki.pl/", "https://mokis.duszniki.pl/"] },
  { code: "EVT-KUD-KCK", jst: "KUD", category: "culture", place: "KCKiS Kudowa-Zdrój", urls: ["https://kckis.pl/"] },
  { code: "EVT-BYS-MGOK", jst: "BYS", category: "culture", place: "MGOK Bystrzyca Kłodzka", urls: ["https://kultura.bystrzycaklodzka.info/"] },
  { code: "EVT-LAD-CKIR", jst: "LAD", category: "culture", place: "CKiR Lądek-Zdrój", urls: ["https://ckirladek.pl/"] },
  { code: "EVT-STR-CETIK", jst: "STR", category: "culture", place: "CETiK Stronie Śląskie", urls: ["https://cetik.stronie.pl/"] },
  { code: "EVT-RAD-GCK", jst: "RAD", category: "culture", place: "GCKiBP / GCKSiT Radków", urls: ["https://gorystolowe.info/", "https://gckibpradkow.naszastrona.net/"] },
  { code: "EVT-SZC-MOK", jst: "SZC", category: "culture", place: "MOK Szczytna", urls: ["https://mok-szczytna.pl/", "http://mok-szczytna.pl/"] },
  { code: "EVT-MIE-MGOK", jst: "MIE", category: "culture", place: "MGOK Międzylesie", urls: ["https://www.mgok.eu/"] },
  { code: "EVT-LEN-GOK", jst: "LEN", category: "culture", place: "GOKiB Lewin Kłodzki", urls: ["https://goklewinklodzki.pl/"] }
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
  /^(czytaj\s+wi[eę]cej|wi[eę]cej|szczeg[oó][łl]y|zobacz(\s+wi[eę]cej|\s+wszystkie)?|strona\s+g[łl][oó]wna|kontakt|regulamin|polityka\s+prywatno[sś]ci|rodo|bip|deklaracja\s+dost[eę]pno[sś]ci|archiwum|kalendarz|wydarzenia|aktualno[sś]ci|galeria|o\s+nas|szukaj|menu|zamknij|wstecz|dalej|poprzedni|nast[eę]pny|mapa\s+strony)$/i;

function foldPl(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l");
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;|&#039;|&#8217;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&ndash;|&#8211;/gi, "–")
    .replace(/&mdash;|&#8212;/gi, "—")
    .replace(/&#8220;|&#8221;|&#8222;/gi, '"')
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

async function fetchText(url, accept = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8", timeoutMs = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: accept,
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

function extractAllDates(text, refYear, todayIso) {
  const raw = String(text || "");
  if (!raw) return [];

  const timeMatch = raw.match(/(?:godz\.?\s*|o\s+)?\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/i);
  const timeStr = timeMatch ? `${pad2(Number(timeMatch[1]))}:${timeMatch[2]}` : "";
  const found = [];

  for (const m of raw.matchAll(/\b(202[5-9]|2030)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g)) {
    const iso = makeIso(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) found.push({ iso, timeStr });
  }

  for (const m of raw.matchAll(/\b(0?[1-9]|[12]\d|3[01])[.\-/](0?[1-9]|1[0-2])[.\-/](202[5-9]|2030)\b/g)) {
    const iso = makeIso(Number(m[3]), Number(m[2]), Number(m[1]));
    if (iso) found.push({ iso, timeStr });
  }

  const folded = foldPl(raw);
  for (const m of folded.matchAll(
    /\b(0?[1-9]|[12]\d|3[01])\s+(styczen|stycznia|sty|luty|lutego|lut|marzec|marca|mar|kwiecien|kwietnia|kwi|maj|maja|czerwiec|czerwca|cze|lipiec|lipca|lip|sierpien|sierpnia|sie|wrzesien|wrzesnia|wrz|pazdziernik|pazdziernika|paz|listopad|listopada|lis|grudzien|grudnia|gru)\.?(?:\s+(202[5-9]|2030))?\b/g
  )) {
    const d = Number(m[1]);
    const mo = MONTHS_PL[m[2]];
    let y = m[3] ? Number(m[3]) : refYear;
    let iso = makeIso(y, mo, d);
    // Jeśli w grudniu pojawia się np. "15 stycznia" bez roku, przesuń na kolejny rok
    if (iso && !m[3] && iso < todayIso && mo <= 3 && todayIso.slice(5, 7) >= "11") {
      iso = makeIso(y + 1, mo, d);
    }
    if (iso) found.push({ iso, timeStr });
  }

  return found;
}

function pickUpcomingDate(text, refYear, todayIso, maxIso) {
  const candidates = extractAllDates(text, refYear, todayIso)
    .filter((d) => d.iso >= todayIso && d.iso <= maxIso)
    .sort((a, b) => a.iso.localeCompare(b.iso));
  return candidates[0] || null;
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

function parseJsonLdEvents(html, baseUrl, source, refYear, todayIso, maxIso) {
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

      const dateInfo = pickUpcomingDate(String(ev.startDate || ""), refYear, todayIso, maxIso);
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

async function fetchWpApiEvents(originUrl, source, refYear, todayIso, maxIso) {
  const base = originUrl.replace(/\/+$/, "");
  const results = [];

  // 1) The Events Calendar API (częste na stronach ośrodków kultury)
  const tribeRes = await fetchText(`${base}/wp-json/tribe/events/v1/events?per_page=15`, "application/json", 8000);
  if (tribeRes.ok && tribeRes.text.trim().startsWith("{")) {
    try {
      const data = JSON.parse(tribeRes.text);
      for (const ev of data.events || []) {
        const title = cleanTitle(ev.title || "");
        if (!isValidTitle(title)) continue;
        const dateInfo = pickUpcomingDate(String(ev.start_date || ""), refYear, todayIso, maxIso);
        if (!dateInfo) continue;
        results.push({
          jst: source.jst,
          iso: dateInfo.iso,
          date: formatDateLabel(dateInfo.iso, dateInfo.timeStr),
          title,
          place: stripTags(ev.venue?.venue || "") || source.place,
          category: source.category,
          url: toAbsoluteUrl(ev.url || "", originUrl) || originUrl
        });
      }
    } catch {}
  }
  if (results.length) return results;

  // 2) Standardowe wpisy WordPress
  const endpoint = `${base}/wp-json/wp/v2/posts?per_page=15&_fields=title,link,excerpt,content`;
  const res = await fetchText(endpoint, "application/json", 8000);
  if (!res.ok || !res.text.trim().startsWith("[")) return [];

  let posts;
  try {
    posts = JSON.parse(res.text);
  } catch {
    return [];
  }
  if (!Array.isArray(posts)) return [];

  for (const p of posts) {
    const title = cleanTitle(p.title?.rendered || "");
    if (!isValidTitle(title)) continue;

    const bodyText = `${title} ${stripTags(p.excerpt?.rendered || "")} ${stripTags(p.content?.rendered || "").slice(0, 1200)}`;
    const dateInfo = pickUpcomingDate(bodyText, refYear, todayIso, maxIso);
    if (!dateInfo) continue;

    results.push({
      jst: source.jst,
      iso: dateInfo.iso,
      date: formatDateLabel(dateInfo.iso, dateInfo.timeStr),
      title,
      place: source.place,
      category: source.category,
      url: toAbsoluteUrl(p.link || "", originUrl) || originUrl
    });
  }
  return results;
}

async function fetchRssEvents(originUrl, source, refYear, todayIso, maxIso) {
  const endpoint = `${originUrl.replace(/\/+$/, "")}/feed/`;
  const res = await fetchText(endpoint, "application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.8", 8000);
  if (!res.ok || !/<(item|entry)\b/i.test(res.text)) return [];

  const results = [];
  const items = res.text.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  for (const m of items) {
    const block = m[1];
    const rawTitle = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
    const rawLink = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] || "";
    const rawDesc = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i)?.[1] || "";

    const title = cleanTitle(rawTitle);
    if (!isValidTitle(title)) continue;

    const dateInfo = pickUpcomingDate(`${title} ${stripTags(rawDesc)}`, refYear, todayIso, maxIso);
    if (!dateInfo) continue;

    results.push({
      jst: source.jst,
      iso: dateInfo.iso,
      date: formatDateLabel(dateInfo.iso, dateInfo.timeStr),
      title,
      place: source.place,
      category: source.category,
      url: toAbsoluteUrl(stripTags(rawLink), originUrl) || originUrl
    });
  }
  return results;
}

function parseHtmlArticleEvents(html, baseUrl, source, refYear, todayIso, maxIso) {
  const results = [];
  const cleaned = String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ");

  const articleBlocks = Array.from(
    cleaned.matchAll(/<article\b[^>]*>([\s\S]{35,2400}?)<\/article>/gi)
  ).map((m) => m[1]);

  const classedBlocks = Array.from(
    cleaned.matchAll(
      /<(li|div)\b[^>]*(?:event|wydarzen|imprez|koncert|spektakl|post|news|aktualn|tribe|mec|kalendarz)[^>]*>([\s\S]{35,2400}?)<\/\1>/gi
    )
  ).map((m) => m[2]);

  for (const snippet of [...articleBlocks, ...classedBlocks]) {
    const timeAttr = snippet.match(/<time\b[^>]*datetime=["']([^"']+)["']/i)?.[1] || "";
    const text = stripTags(snippet);
    const dateInfo =
      pickUpcomingDate(timeAttr, refYear, todayIso, maxIso) ||
      pickUpcomingDate(text, refYear, todayIso, maxIso);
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
    let workingOrigin = "";

    for (const url of src.urls) {
      const page = await fetchText(url);
      if (!page.ok) {
        console.warn(`[EVENTS][WARN] ${src.code} (${url}): HTTP ${page.status || page.error}`);
        continue;
      }
      hadSuccessPage = true;
      try {
        workingOrigin = new URL(page.url).origin;
      } catch {
        workingOrigin = url;
      }

      const ldEvents = parseJsonLdEvents(page.text, page.url, src, refYear, todayIso, maxIso);
      srcEvents.push(...ldEvents);

      if (!srcEvents.length) {
        const htmlEvents = parseHtmlArticleEvents(page.text, page.url, src, refYear, todayIso, maxIso);
        srcEvents.push(...htmlEvents);
      }

      if (srcEvents.length >= MAX_PER_SOURCE) break;
    }

    // Jeśli strona główna działała, ale HTML/JSON-LD dał 0 — sprawdź WP REST API i RSS
    if (hadSuccessPage && !srcEvents.length && workingOrigin) {
      const wpEvents = await fetchWpApiEvents(workingOrigin, src, refYear, todayIso, maxIso);
      srcEvents.push(...wpEvents);
      if (!srcEvents.length) {
        const rssEvents = await fetchRssEvents(workingOrigin, src, refYear, todayIso, maxIso);
        srcEvents.push(...rssEvents);
      }
    }

    const validUpcoming = srcEvents
      .filter((e) => e.iso >= todayIso && e.iso <= maxIso)
      .slice(0, MAX_PER_SOURCE);

    if (hadSuccessPage) okSources++;
    console.log(`[EVENTS][INFO] ${src.code}: nadchodzace=${validUpcoming.length}`);
    allCollected.push(...validUpcoming);
    await new Promise((r) => setTimeout(r, 120));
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
