import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { resolveRegion } from "./lib/regions.mjs";

const REGION = resolveRegion();
const FEED_PATH = REGION.dataPath("feed-full.json");
const SOURCES_PATH = REGION.dataPath("sources.json");
const ESESJA_CACHE_PATH = REGION.dataPath("esesja-cache.json");

const esesjaCache = fs.existsSync(ESESJA_CACHE_PATH)
  ? JSON.parse(fs.readFileSync(ESESJA_CACHE_PATH, "utf8"))
  : { bySource: {} };
const esesjaBySource = esesjaCache.bySource || {};

const raw = fs.existsSync(FEED_PATH)
  ? JSON.parse(fs.readFileSync(FEED_PATH, "utf8"))
  : { sources: [], items: [], events: [] };

const sources = fs.existsSync(SOURCES_PATH)
  ? JSON.parse(fs.readFileSync(SOURCES_PATH, "utf8"))
  : (Array.isArray(raw.sources) ? raw.sources : []);

const prevItems = Array.isArray(raw.items) ? raw.items : [];
const prevEvents = Array.isArray(raw.events) ? raw.events : [];

const MONTHS_PL = {
  stycznia: 1, lutego: 2, marca: 3, kwietnia: 4, maja: 5, czerwca: 6,
  lipca: 7, sierpnia: 8, września: 9, wrzesnia: 9, października: 10,
  pazdziernika: 10, listopada: 11, grudnia: 12
};

const MIN_FRESH_YEAR = 2025;
const MAX_ITEMS_PER_SOURCE = 20;
const MAX_TOTAL_ITEMS = 600;

const SECTION_HUB_REGEX = /^(sesje rady powiatu kłodzkiego|komisje rady powiatu kłodzkiego|interpelacje oraz zapytania radnych wraz z odpowiedziami|uchwały zarządu|rejestr uchwał zarządu|informacje z posiedzeń)$/i;

const EVENT_HUB_REGEX = /^(og[łl]oszenia\s+o\s+zwo[łl]aniu\s+sesji|proponowany\s+porz[aą]dek\s+obrad\s+sesji\s+rady\s+miejskiej|posiedzenia\s+komisji\s+rady\s+miejskiej|zawiadomienia\s+o\s+posiedzeniach\s+komisji(?:\s+20\d{2}\s*r\.?)?)$/i;

const IGNORE_TITLE_REGEX = /^(strona główna|powrót do strony głównej|menu|kontakt|szukaj|wyszukaj|więcej|zobacz wszystkie|czytaj więcej.*|przejdź do.*|archiwum|mapa strony|mapa serwisu|mapa biuletynu|deklaracja dostępności|polityk[aię]\s+prywatno[śs]ci.*|polityce\s+prywatno[śs]ci.*|bip|esesja|zaloguj|logowanie|rejestracja|rejestracja\s*\/\s*logowanie.*|powrót|dalej|poprzednia|następna|klauzula informacyjna.*|regulamin organizacyjny|zintegrowany system zarządzania|rejestry, ewidencje i archiwa|badanie satysfakcji klientów|statut .*|zarządzenia starosty|redakcja bip|instrukcja korzystania.*|dane kontaktowe|kierownictwo urzędu|godziny pracy urzędu|biuletyn informacji publicznej.*|dostępny urząd|plany działań na rzecz poprawy zapewnienia dostępności|odznaki honorowe .*|doroczna nagroda starosty .*|wydziały starostwa|ogłoszenia wydziałów starostwa|karty opisu usług|wyniki wyborów|uchwały powiatowej komisji wyborczej|okręgi wyborcze i liczba mandatów|powiatowa komisja wyborcza|listy kandydatów .*|komunikaty i informacje|witamy na nowej stronie biuletynu informacji publicznej|wykaz telefonów|pracownicy wydziału|wykaz pracowników|do góry|wersja do wydruku|drukuj|drukuj dokument|historia wersji|wypisz aktualne informacje|statystyki|aktualności|załatwianie spraw|rada miejska|komisje rady miejskiej|uchwały rady miejskiej|przewodniczący rady|skład rady miejskiej|dyżury radnych|burmistrz miasta|zastępca burmistrza|urząd miasta i gminy|organizacja urzędu miejskiego|jednostki organizacyjne|sołectwa|oświadczenia majątkowe|wybory|druki|ogłoszenia|komunikaty|przyjmowanie interesantów|kadencja\s+20\d{2}\s*[-–]\s*20\d{2}|fundusze europejskie|referat\s+(organizacyjny|finansowy|.*)|dokumenty, formularze i wnioski do pobrania|wzory wniosków do pobrania|informacje o działaniu urzędu|wykaz stanowisk i komórek organizacyjnych|regulamin naboru|kwestionariusz osobowy kandydata|kontrole\s+zewn?[ęe]trzne|kontrole\s+20\d{2}|sprawozdania finansowe\s+20\d{2}|podatki i opłaty lokalne w\s+20\d{2}\s+roku|zarządzenia burmistrza(?:\s+miasta i gminy.*)?\s+20\d{2}.*|zarządzenia\s+20\d{2}\s*r\.?|ogłoszenia o przetargach|ogłoszenia, obwieszczenia i informacje\s+20\d{2}\s*r\.?|wyniki naborów na stanowiska urzędnicze|plan zamówień publicznych|sprawozdania\s*-\s*(burmistrz|rada miasta)|spr\.?\s*burmistrza.*|sprawozdania z konsultacji społecznych|interpelacje i (odpowiedzi|zapytania radnych).*|transmisje sesji.*|petycje do rady miejskiej|ogłoszenia o zwołaniu sesji|proponowany porządek obrad sesji rady miejskiej|posiedzenia komisji rady miejskiej|zawiadomienia o posiedzeniach komisji(?:\s+20\d{2}\s*r\.?)?|wystąpienia przewodniczącego rady.*|włącz wersję kontrastową.*|na skróty|prawo lokalne|szczegóły|pokaż więcej.*|.*portal mieszkańca.*|\(?\+?\d[\d\s()-]{6,}\)?|\d+)$/i;

function normalizeItemTitle(title, url = "") {
  let t = decodeHtml(title)
    .replace(/^[>»›•\s]+/, "")
    .replace(/\s+kliknij,\s*aby\s+przej[śs][ćc]\s+do\s+dalszej\s+cz[ęe][śs]ci\s+informacji\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (/^\d+\s*\/\s*\d{2,4}$/.test(t) && /\/zarzadzenie\//i.test(url)) {
    t = `Zarządzenie nr ${t}`;
  } else if (/^\d+\s*\/\s*[IVXLCDM]+\s*\/\s*\d{2,4}$/i.test(t) && /\/uchwala\//i.test(url)) {
    t = `Uchwała nr ${t}`;
  }
  return t;
}

function classifyItemCategory(it) {
  const s = String(it?.s || "").toUpperCase();
  const t = String(it?.t || "");
  const sum = String(it?.summary || "");
  const u = String(it?.u || "");
  const text = `${t} ${sum}`;

  if (isScheduledMeetingTitle(t) || /^(SES|ES|KOM)-/.test(s) || /\b(sesj[ai]|posiedzeni[ae]\s+komisji|porz[aą]dek\s+obrad)\b/i.test(t)) {
    return "sesje";
  }
  if (/\b(nieruchomo[śs][ćc]|dzia[łl]k[ai]|przetarg|dzier[żz]aw|zbyci[ae]|sprzeda[żz]|wynaj[ęe]ci|lokal\s+mieszkaln|warunk[oó]w\s+zabudowy|planu\s+zagospodarowania|mpzp|rokowani|zam[oó]wie[ńn]\s+publicznych)\b/i.test(text)) {
    return "nieruchomosci";
  }
  if (/\b(rdo[śs]|woo[śs]|[śs]rodowisk|wodnoprawn|wody\s+polskie|odpad[oó]w|azbest|powietrz|pm10|przeciwpowodzi|pow[oó]d[źz]|budow[ay]|wiadukt|drog[ai]|fotowoltaicz|konsultacj[ei]\s+spo[łl]eczn|rewitalizacj|taryf[ay].*wod|p[oó]l\s+elektromagnetycznych|k[aą]pielisk)\b/i.test(text)) {
    return "srodowisko";
  }
  if (/\b(uchwa[łl][yaę]|zarz[aą]dzeni[ae]|opinia\s+rio|bud[żz]et|wieloletniej\s+prognozy\s+finansowej|postanowieni[ae]|statut)\b/i.test(text) || /\/(uchwala|zarzadzenie)\//i.test(u)) {
    return "akty";
  }
  return "urzad";
}

function makeItemId(sourceCode, keyText) {
  const hash = crypto
    .createHash("sha1")
    .update(String(keyText || ""))
    .digest("hex")
    .slice(0, 12);
  return `${sourceCode}-${hash}`;
}

function isScheduledMeetingTitle(title) {
  const s = String(title || "").replace(/^[>»›•\s]+/, "").trim();
  if (!s) return false;
  if (EVENT_HUB_REGEX.test(s)) return false;
  if (/^(uchwa[łl][yaę]|protok[oó][łl]|wykaz(\s+(uchwa[łl]|g[łl]osowa[ńn]))?|wyniki\s+g[łl]osowa[ńn]|transmisj|nagranie|rejestr|odwo[łl]anie\s+posiedzenia)/i.test(s)) {
    return false;
  }
  if (/\b(wykaz|lista|zestawienie|komplet)\b.*\bw\s+dniu\b.*\broku\b/i.test(s)) {
    return false;
  }
  return /(zawiadomieni[ea]\s+o\s+(?:(?:wsp[oó]lnym|nadzwyczajn(?:ej|ym)|wyjazdowym|sta[łl]ych|zwyczajn(?:ej|ym)|[IVXLCDM]+)\s+)?(?:sesj|posiedzeni|komisj)|zwo[łl]ani[eu]\s+(?:(?:nadzwyczajnej|zwyczajnej|uroczystej|[IVXLCDM]+)\s+)?sesj|porz[aą]dek\s+obrad|termin(?:y|[oó]w)?\s+(sesj|posiedze[ńn]|posiedzeni|komisj)|(?:wsp[oó]lne\s+)?posiedzeni[ae]\s*(?::\s*)?(?:wyjazdowe\s+)?komisj|informacj[aą]\s+o\s+posiedzeni|^\s*(?:\d+|[IVXLCDM]+)\s+komisj[ai]\b|s\s*e\s*s\s*j\s*a\s+(rady|nadzwyczajna|zwyczajna|absolutoryjna|bud[żz]etowa)|\b[IVXLCDM]+\s+(?:nadzwyczajna\s+)?sesj[ai]\b)/i.test(s);
}

function isBareIdentifierTitle(title) {
  const s = String(title || "").trim();
  if (!s) return true;
  return (
    /^\d+\s*\/\s*\d{2,4}$/i.test(s) ||
    /^\d+\s*\/\s*[IVXLCDM]+\s*\/\s*\d{2,4}$/i.test(s) ||
    /^(zarz[aą]dzenie(\s+nr)?|uchwa[łl]a(\s+nr)?)\s+[a-z0-9./-]+$/i.test(s) ||
    /^[A-ZŁŚŻŹĆŃ]{2,}\.[0-9A-Z./-]+$/i.test(s) ||
    /^opinia\s+rio\b/i.test(s) ||
    /^(wa[żz]na\s+informacja|obwieszczenie|wykaz\s+telefon[oó]w|pracownicy\s+wydzia[łl]u)$/i.test(s)
  );
}

function isJunkSummary(text) {
  const clean = String(text || "").trim();
  if (!clean) return true;
  return /^(aktualno[śs]ci\s*[•|-]\s*informacje\s+dla\s+mieszka[ńn]c[oó]w|biuletyn\s+informacji\s+publicznej)$/i.test(clean);
}

function looksLikePersonOnly(s) {
  const clean = String(s || "").trim();
  if (!clean) return false;
  if (/\b(budowa|monta[żz]|rozbudowa|przebudowa|instalacj|sieci|ul\.|dz\.|przy[jję]to|nowa\s+ruda|radk[oó]w|k[łl]odzko)\b/i.test(clean)) {
    return false;
  }
  return /^[A-ZŁŚŻŹĆŃ][a-złśżźća-ząęóśłżźćń]+(?:\s+(?:i|oraz)\s+[A-ZŁŚŻŹĆŃ][a-złśżźća-ząęóśłżźćń]+|\s+[A-ZŁŚŻŹĆŃ][a-złśżźća-ząęóśłżźćń]+){1,3}$/.test(clean);
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&oacute;/g, "ó")
    .replace(/&Oacute;/g, "Ó")
    .replace(/&bdquo;/gi, "„")
    .replace(/&rdquo;/gi, "”")
    .replace(/&ldquo;/gi, "“")
    .replace(/&ndash;/gi, "–")
    .replace(/&mdash;/gi, "—")
    .replace(/&hellip;/gi, "…")
    .replace(/&laquo;/gi, "«")
    .replace(/&raquo;/gi, "»")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(html) {
  return decodeHtml(String(html || "").replace(/<[^>]+>/g, " "));
}

function stripScriptsAndStyles(html) {
  return String(html || "")
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ");
}

function stripChromeSections(html) {
  return stripScriptsAndStyles(html)
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, (m) =>
      /<(?:main|article|table)\b/i.test(m) ? m : " "
    )
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, (m) =>
      /<(?:main|article|table)\b/i.test(m) ? m : " "
    );
}

function resolveUrl(href, baseUrl) {
  try {
    const clean = decodeHtml(String(href || "")).trim();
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

function sameHostname(urlA, urlB) {
  try {
    const a = new URL(urlA).hostname.replace(/^www\./i, "").toLowerCase();
    const b = new URL(urlB).hostname.replace(/^www\./i, "").toLowerCase();
    return a === b;
  } catch {
    return false;
  }
}

function hasFullYearDate(str) {
  return /(?<!\d)20\d{2}(?=(?:\s*r\.?(?!\w))|(?!\w))/i.test(String(str || ""));
}

function hasTimePart(str) {
  return /\b([01]?\d|2[0-3]):[0-5]\d\b/.test(String(str || ""));
}

function parseDateFromText(text) {
  const s = String(text || "");
  let year = 0, month = 0, day = 0;

  let m = s.match(/(?<!\d)(20\d{2})[-./](\d{1,2})[-./](\d{1,2})(?!\d)/);
  if (m) {
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
  } else {
    m = s.match(/(?<!\d)(\d{1,2})[.-](\d{1,2})[.-](20\d{2})(?=(?:\s*r\.?(?!\w))|(?!\w))/i);
    if (m) {
      day = Number(m[1]);
      month = Number(m[2]);
      year = Number(m[3]);
    } else {
      m = s.match(/(?<!\d)(\d{1,2})\s+(stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|wrze[śs]nia|pa[źz]dziernika|listopada|grudnia)\s+(20\d{2})(?=(?:\s*r\.?(?!\w))|(?!\w))/i);
      if (m) {
        day = Number(m[1]);
        month = MONTHS_PL[m[2].toLowerCase()] || 0;
        year = Number(m[3]);
      }
    }
  }

  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;

  let time = "";
  const tm =
    s.match(/(?:godz\.?\s*|godzinie\s+|g\.?\s*|o\s+|,\s*|\s)\b([01]?\d|2[0-3]):([0-5]\d)\b/i) ||
    s.match(/(?:godz\.?\s*|godzinie\s+|g\.?\s*)\b([01]?\d|2[0-3])\.([0-5]\d)\b/i);
  if (tm) {
    time = `${pad(tm[1])}:${tm[2]}`;
  }

  const iso = `${year}-${pad(month)}-${pad(day)}`;
  const label = time ? `${pad(day)}.${pad(month)}.${year} ${time}` : `${pad(day)}.${pad(month)}.${year}`;
  const sortKey = `${iso}T${time || "00:00"}`;

  return { iso, label, sortKey, time, year };
}

function parseRssPubDate(pubDateStr) {
  const dt = new Date(String(pubDateStr || "").trim());
  if (Number.isNaN(dt.getTime())) return null;
  const parts = new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(dt);
  const p = (type) => parts.find((x) => x.type === type)?.value || "00";
  const year = Number(p("year"));
  const month = p("month");
  const day = p("day");
  const time = `${p("hour")}:${p("minute")}`;
  const iso = `${year}-${month}-${day}`;
  return { iso, label: `${day}.${month}.${year} ${time}`, sortKey: `${iso}T${time}`, time, year };
}

function extractItemsFromRss(xml, source, baseUrl) {
  const results = [];
  const seenUrls = new Set();
  const itemRegex = /<item\b[\s\S]*?<\/item>/gi;
  let match;

  while ((match = itemRegex.exec(String(xml || ""))) !== null) {
    const block = match[0];
    const titleRaw = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
    const linkRaw =
      block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] ||
      block.match(/<guid\b[^>]*>([\s\S]*?)<\/guid>/i)?.[1] ||
      "";
    const pubDateRaw = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] || "";
    const descRaw = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i)?.[1] || "";

    const title = stripTags(titleRaw);
    if (isJunkTitle(title)) continue;

    const url = resolveUrl(decodeHtml(linkRaw), baseUrl);
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);

    const parsedDate = parseDateFromText(title) || parseRssPubDate(decodeHtml(pubDateRaw));
    const summary = cleanSummaryText(stripTags(descRaw));

    results.push({
      id: makeItemId(source.code, url),
      s: source.code,
      d: parsedDate ? parsedDate.label : "",
      iso: parsedDate ? parsedDate.iso : "",
      t: title,
      summary,
      u: url
    });

    if (results.length >= 35) break;
  }

  return results;
}


function extractDirectPdfUrl(html, baseUrl) {
  const cleanHtml = stripChromeSections(html);
  const rx = /<a\b[^>]*href=["']([^"']+\.pdf(?:\?[^"']*)?)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const pdfs = [];
  let m;
  while ((m = rx.exec(cleanHtml)) !== null) {
    const url = resolveUrl(m[1], baseUrl);
    if (!url || !sameHostname(url, baseUrl)) continue;
    const text = stripTags(m[2]);
    pdfs.push({ url, text });
  }
  if (pdfs.length === 1) return pdfs[0].url;
  const preferred = pdfs.find((p) => /zawiadomieni|porz[aą]dek|sesj|posiedzeni/i.test(p.text + " " + p.url));
  return preferred ? preferred.url : "";
}

function extractMeetingTerminDate(html, fallbackTitle = "") {
  const plain = stripTags(html);
  const m = plain.match(/Termin\s*:?\s*([^\n]{0,70})/i);
  if (m && m[1]) {
    const parsed = parseDateFromText(m[1]);
    if (parsed) return parsed;
  }
  const wDniu = plain.match(/w\s+dniu\s+([^\n]{6,75}?godz(?:\.|inie)?\s*[01]?\d[:.][0-5]\d)/i);
  if (wDniu && wDniu[1]) {
    const parsed = parseDateFromText(wDniu[1]);
    if (parsed) return parsed;
  }
  const fromTitle = parseDateFromText(fallbackTitle);
  if (fromTitle && !fromTitle.time) {
    const gm = plain.match(/(?:o\s+)?godz(?:\.|inie)?\s*([01]?\d|2[0-3])[:.]([0-5]\d)\b/i);
    if (gm) {
      const time = `${pad(gm[1])}:${gm[2]}`;
      const [y, mo, da] = fromTitle.iso.split("-");
      return {
        iso: fromTitle.iso,
        label: `${da}.${mo}.${y} ${time}`,
        sortKey: `${fromTitle.iso}T${time}`,
        time,
        year: fromTitle.year
      };
    }
  }
  return null;
}

function extractMetryczkaDate(html) {
  const plain = stripTags(html);
  const labels = [
    /Data\s+ostatniej\s+(?:aktualizacji|zmiany)\s*:?\s*(\d{1,2}[.-]\d{1,2}[.-]20\d{2}(?:\s+\d{1,2}:\d{2})?|20\d{2}-\d{2}-\d{2}(?:\s+\d{1,2}:\d{2})?)/i,
    /Data\s+modyfikacji\s*:?\s*(\d{1,2}[.-]\d{1,2}[.-]20\d{2}(?:\s+\d{1,2}:\d{2})?|20\d{2}-\d{2}-\d{2}(?:\s+\d{1,2}:\d{2})?)/i,
    /Data\s+(?:opublikowania|dodania)\s*:?\s*(\d{1,2}[.-]\d{1,2}[.-]20\d{2}(?:\s+\d{1,2}:\d{2})?|20\d{2}-\d{2}-\d{2}(?:\s+\d{1,2}:\d{2})?)/i,
    /Data\s+wytworzenia\s*:?\s*(\d{1,2}[.-]\d{1,2}[.-]20\d{2}(?:\s+\d{1,2}:\d{2})?|20\d{2}-\d{2}-\d{2}(?:\s+\d{1,2}:\d{2})?)/i,
    /Udost[eę]pniono\s*:?\s*(\d{1,2}[.-]\d{1,2}[.-]20\d{2}(?:\s+\d{1,2}:\d{2})?)/i,
    /Opublikowano\s*:?\s*(\d{1,2}[.-]\d{1,2}[.-]20\d{2}(?:\s+\d{1,2}:\d{2})?)/i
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

function cleanSummaryText(text) {
  const cleaned = String(text || "")
    .replace(/\b(status|z\s+dnia|wydane\s+przez|za[łl][aą]czniki?|metryczka|data\s+(opublikowania|wytworzenia|aktualizacji|modyfikacji)|wytworzy[łl]|opublikowa[łl]\s+w\s+bip|odpowiedzialny\s+za\s+tre[śs][ćc]|liczba\s+wy[śs]wietle[ńn]|liczba\s+pobra[ńn])\s*:[\s\S]*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 190);
  return isJunkSummary(cleaned) ? "" : cleaned;
}

function extractRejestrBipSummary(html, title = "") {
  const blockHtml = stripChromeSections(html);
  const withBreaks = blockHtml
    .replace(/<\/(p|div|li|tr|h[1-6]|dt|dd|td|th|section|article)|br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const lines = withBreaks
    .split(/\r?\n/)
    .map((l) => decodeHtml(l))
    .filter((l) => l.length >= 4 && l.length <= 220)
    .filter((l) => !/^(menu|bip\.gov\.pl|internetowy\s+serwis|menu\s+redakcyjne|starostwo\s+powiatowe|urz[aą]d\s+miasta|urz[aą]d\s+miejski|wyszukiwarka|wpisz\s+fraz[eę]|metryczka|xml|drukuj|obowi[aą]zuje|wytworzono|wprowadzono|udost[eę]pniono|przez:|od\s+\d{2}[-.]\d{2}[-.]20\d{2}|do\s+\d{2}[-.]\d{2}[-.]20\d{2})/i.test(l))
    .filter((l) => {
      const t = String(title || "").trim().toLowerCase();
      if (!t) return true;
      const low = l.toLowerCase();
      return low !== t && !low.startsWith(t + " ");
    });

  if (!lines.length) return "";

  const withoutPersons = lines.filter((l) => !looksLikePersonOnly(l));
  const picked = (withoutPersons.length ? withoutPersons : lines)
    .filter((l) => !/^przy[jję]to\s+bez\s+sprzeciwu/i.test(l))
    .slice(0, 2);

  return cleanSummaryText(picked.join(" • "));
}

function extractSummaryFromHtml(html, title = "", mode = "") {
  const cleanHtml = stripChromeSections(html);
  const plain = stripTags(cleanHtml);

  const wSprawie = plain.match(/\bW\s+sprawie\s*:\s*([^\n]{8,190})/i);
  if (wSprawie && wSprawie[1]) {
    const cleaned = cleanSummaryText(wSprawie[1]);
    if (cleaned.length >= 8) return cleaned;
  }

  const labeled = plain.match(/\b(?:przedmiot|temat|opis)\s*:\s*([^.\n]{10,190})/i);
  if (labeled && labeled[1]) {
    const cleaned = cleanSummaryText(labeled[1]);
    if (cleaned.length >= 10) return cleaned;
  }

  const m = plain.match(/\b(w\s+sprawie\s+[^.\n]{10,190}|dotyczy\s+[^.\n]{10,190})/i);
  if (m && m[1]) {
    const cleaned = cleanSummaryText(m[1]);
    if (cleaned.length >= 10) return cleaned;
  }

  if (mode === "bip_rejestr" || /bip\.powiat\.klodzko\.pl/i.test(html)) {
    const sum = extractRejestrBipSummary(html, title);
    if (sum) return sum;
  }

  const meta = String(html || "").match(
    /<meta\b[^>]*name=["']description["'][^>]*content=["']([^"']{20,200})["']/i
  );
  if (meta && meta[1]) {
    const decoded = cleanSummaryText(decodeHtml(meta[1]));
    if (decoded && !/biuletyn informacji publicznej/i.test(decoded)) return decoded;
  }

  return "";
}

const BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7"
};

async function fetchPageOnce(url, timeoutMs) {
  const res = await fetch(url, {
    headers: BROWSER_HEADERS,
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs)
  });
  const ct = String(res.headers.get("content-type") || "").toLowerCase();
  if (!res.ok) {
    return { ok: false, html: null, finalUrl: res.url || url, status: res.status, ct, error: `HTTP ${res.status}` };
  }
  if (ct && !ct.includes("html") && !ct.includes("xml") && !ct.includes("rss") && !ct.includes("text")) {
    return { ok: false, html: null, finalUrl: res.url || url, status: res.status, ct, error: `typ ${ct}` };
  }
  const html = await res.text();
  return { ok: true, html, finalUrl: res.url || url, status: res.status, ct, error: "" };
}

const TLS_ERROR_CODES = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "ERR_TLS_CERT_ALTNAME_INVALID"
]);

function fetchHttpsInsecure(url, timeoutMs, redirectsLeft = 5) {
  return new Promise((resolve) => {
    const req = https.get(
      url,
      { headers: BROWSER_HEADERS, rejectUnauthorized: false, timeout: timeoutMs },
      (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = resolveUrl(res.headers.location, url);
          if (nextUrl && /^https:\/\//i.test(nextUrl)) {
            resolve(fetchHttpsInsecure(nextUrl, timeoutMs, redirectsLeft - 1));
            return;
          }
        }
        const ct = String(res.headers["content-type"] || "").toLowerCase();
        if (status < 200 || status >= 300) {
          res.resume();
          resolve({ ok: false, html: null, finalUrl: url, status, ct, error: `HTTP ${status}` });
          return;
        }
        if (ct && !ct.includes("html") && !ct.includes("xml") && !ct.includes("rss") && !ct.includes("text")) {
          res.resume();
          resolve({ ok: false, html: null, finalUrl: url, status, ct, error: `typ ${ct}` });
          return;
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const html = Buffer.concat(chunks).toString("utf8");
          resolve({ ok: true, html, finalUrl: url, status, ct, error: "" });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, html: null, finalUrl: url, status: 0, ct: "", error: "timeout" });
    });
    req.on("error", (err) => {
      resolve({ ok: false, html: null, finalUrl: url, status: 0, ct: "", error: err.code || err.message });
    });
  });
}

async function fetchPage(url, timeoutMs = 12000) {
  try {
    return await fetchPageOnce(url, timeoutMs);
  } catch (err) {
    const code = err?.cause?.code || err?.code || "";
    const reason = code || err?.cause?.message || err?.message || "fetch error";

    if (/^https:\/\//i.test(url) && TLS_ERROR_CODES.has(code)) {
      return await fetchHttpsInsecure(url, timeoutMs);
    }

    if (/^https:\/\//i.test(url)) {
      try {
        return await fetchPageOnce(url.replace(/^https:\/\//i, "http://"), timeoutMs);
      } catch (err2) {
        const code2 = err2?.cause?.code || err2?.code || "";
        if (TLS_ERROR_CODES.has(code2)) {
          return await fetchHttpsInsecure(url, timeoutMs);
        }
        const reason2 = code2 || err2?.cause?.message || err2?.message || reason;
        return { ok: false, html: null, finalUrl: url, status: 0, ct: "", error: `${reason} / http: ${reason2}` };
      }
    }
    return { ok: false, html: null, finalUrl: url, status: 0, ct: "", error: reason };
  }
}

async function fetchHtml(url, timeoutMs = 12000) {
  const res = await fetchPage(url, timeoutMs);
  return res.ok ? res.html : null;
}

function isJunkTitle(title) {
  const clean = decodeHtml(title);
  if (!clean || clean.length < 4 || clean.length > 260) return true;
  if (/^zpaib\b|\bzpaib\./i.test(clean)) return true;
  if (IGNORE_TITLE_REGEX.test(clean)) return true;
  return false;
}


function extractItemsFromSystemRada(html, source, baseUrl) {
  const results = [];
  const seenUrls = new Set();
  const itemRegex = /<li\b[^>]*class=["'][^"']*timeline-item[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
  let liMatch;

  while ((liMatch = itemRegex.exec(String(html || ""))) !== null) {
    const liHtml = liMatch[1];
    const dateSub = liHtml.match(/<div\b[^>]*class=["'][^"']*card-subtitle[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "";
    const dateStr = stripTags(dateSub);

    const cardRegex = /<div\b[^>]*class=["'][^"']*border-start[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi;
    let cardMatch;
    while ((cardMatch = cardRegex.exec(liHtml)) !== null) {
      const cardHtml = cardMatch[1];
      const timeStr = stripTags(cardHtml.match(/<small\b[^>]*>([\s\S]*?)<\/small>/i)?.[1] || "");
      const heading = stripTags(cardHtml.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i)?.[1] || "");
      const href = cardHtml.match(/<a\b[^>]*href=["']([^"']+)["']/i)?.[1] || "";
      const url = resolveUrl(href, baseUrl);
      if (!heading || !url || seenUrls.has(url)) continue;

      const betweenH2AndP = cardHtml.match(/<\/h2>([\s\S]*?)<p\b/i)?.[1] || "";
      const extra = stripTags(betweenH2AndP).replace(/^Komisj[ae]\s*:\s*/i, "").trim();
      const title = extra ? `${heading} — ${extra}` : heading;
      if (isJunkTitle(title)) continue;

      const parsedDate = parseDateFromText(`${dateStr} ${timeStr}`) || parseDateFromText(dateStr);
      seenUrls.add(url);
      results.push({
        id: makeItemId(source.code, url),
        s: source.code,
        d: parsedDate ? parsedDate.label : "",
        iso: parsedDate ? parsedDate.iso : "",
        t: title,
        summary: "",
        u: url
      });

      if (results.length >= 35) return results;
    }
  }

  return results;
}

function extractItemsFromHtml(rawHtml, source, options = {}) {
  const allowHubs = Boolean(options.allowHubs);
  const baseUrl = options.baseUrl || source.url;
  const mode = String(source.mode || "auto").toLowerCase();

  if (mode === "rss" || /<rss\b/i.test(String(rawHtml || "").slice(0, 600))) {
    return extractItemsFromRss(rawHtml, source, baseUrl);
  }

  if (mode === "system_rada") {
    return extractItemsFromSystemRada(rawHtml, source, baseUrl);
  }

  const runExtract = (html) => {
    const results = [];
    const seenUrls = new Set();
    const seenTitles = new Set();

    const anchorRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;

    while ((match = anchorRegex.exec(html)) !== null) {
      const rawHref = match[1];
      const title = stripTags(match[2]);

      if (isJunkTitle(title)) continue;
      if (!allowHubs && SECTION_HUB_REGEX.test(title)) continue;

      const url = resolveUrl(rawHref, baseUrl);
      if (!url || seenUrls.has(url)) continue;

      const titleKey = title.toLowerCase();
      if (!allowHubs && seenTitles.has(titleKey)) continue;

      if (mode === "bip_attachments") {
        if (!sameHostname(url, baseUrl)) continue;
        if (!/\/pliki?\/\d+/i.test(url) && !/\.(pdf|docx?|odt)(\?|$)/i.test(url)) continue;
      } else if (mode === "biuletyn_net_articles") {
        if (!/[?&](id|aid)=/i.test(url) && !/[?&]bip=2\b/i.test(url) && !/\.pdf(\?|$)/i.test(url)) continue;
      } else if (mode === "biuletyn_net") {
        if (!/[?&](id|aid|cid)=/i.test(url) && !/\.pdf(\?|$)/i.test(url)) continue;
        if (/cid=19&bsc=N$/i.test(url)) continue;
      } else if (mode === "esesja") {
        if (!/\/posiedzenie\//i.test(url)) continue;
      } else if (mode === "bip_rejestr") {
        if (!sameHostname(url, baseUrl) && !/\.pdf(\?|$)/i.test(url)) continue;
        if (!/\/\d{2,}\//i.test(url) && !/\.pdf(\?|$)/i.test(url)) continue;
        if (/rejestr-zmian-stron|jak-przegladac-bip/i.test(url)) continue;
      } else {
        if (!sameHostname(url, baseUrl) && !/\.pdf(\?|$)/i.test(url)) continue;
        if (/(\/kontakt|\/dane-kontaktowe|\/kierownictwo|\/godziny-pracy|\/polityka|\/deklaracja|\/mapa-strony|\/mapa-serwisu|\/mapa-biuletynu|\/redakcja|\/instrukcja|\/pomoc|rejestr-zmian(?:\.html)?\/?$|logowanie|rejestracja|\/szukaj|\?page=|\?print=true|changes__reference_id=|[?&]n=cookies|[?&]arch=0\b|\/attachments\/\d+\/download\/)/i.test(url)) {
          continue;
        }
      }

      const startIdx = Math.max(0, match.index - 220);
      const endIdx = Math.min(html.length, anchorRegex.lastIndex + 220);
      const contextText = stripTags(html.slice(startIdx, endIdx));
      const parsedDate = parseDateFromText(title) || parseDateFromText(contextText);

      seenUrls.add(url);
      seenTitles.add(titleKey);
      results.push({
        id: makeItemId(source.code, url),
        s: source.code,
        d: parsedDate ? parsedDate.label : "",
        iso: parsedDate ? parsedDate.iso : "",
        t: title,
        summary: "",
        u: url
      });

      if (results.length >= 35) break;
    }

    return results;
  };

  return runExtract(stripChromeSections(rawHtml));
}

async function fetchPowiatSubsections(rootHtml, source) {
  const hubs = extractItemsFromHtml(rootHtml, source, { allowHubs: true }).filter((it) =>
    SECTION_HUB_REGEX.test(it.t)
  );
  const collected = [];
  const seenUrls = new Set();

  for (const hub of hubs.slice(0, 6)) {
    try {
      const subHtml = await fetchHtml(hub.u, 10000);
      if (!subHtml) continue;
      const subItems = extractItemsFromHtml(subHtml, source, { baseUrl: hub.u });
      for (const item of subItems) {
        if (seenUrls.has(item.u)) continue;
        seenUrls.add(item.u);
        collected.push(item);
      }
    } catch {}
  }

  return collected;
}

async function fetchSubUrls(source, baseUrl) {
  const subUrls = Array.isArray(source?.subUrls) ? source.subUrls : [];
  if (!subUrls.length) return [];

  const collected = [];
  const seenUrls = new Set();

  for (const rel of subUrls.slice(0, 12)) {
    const target = resolveUrl(rel, baseUrl);
    if (!target || seenUrls.has(target)) continue;
    seenUrls.add(target);

    const page = await fetchPage(target, 10000);
    if (!page.ok || !page.html) continue;

    const items = extractItemsFromHtml(page.html, source, { baseUrl: page.finalUrl });
    for (const it of items) {
      if (!collected.some((x) => x.u === it.u)) collected.push(it);
    }
  }
  return collected;
}


function extractAnchorsInOrder(rawHtml, baseUrl) {
  const html = stripChromeSections(rawHtml);
  const anchors = [];
  const rx = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = rx.exec(html)) !== null) {
    const url = resolveUrl(m[1], baseUrl);
    const title = stripTags(m[2]);
    if (!url || !title) continue;
    anchors.push({ url, title });
  }
  return anchors;
}

async function fetchBiuletynNetKadencja(sitemapHtml, source, baseUrl) {
  const anchors = extractAnchorsInOrder(sitemapHtml, baseUrl);
  const kadencjaRx = /kadencj[ai]\s+(20\d{2})\s*[-–]\s*(20\d{2})/i;

  let section = "";
  let bestSession = null;
  let currentKomisjaKadencjaYear = 0;
  let currentKomisjaName = "";
  const komisjeByYear = new Map();
  const projektyByIso = new Map();

  for (const a of anchors) {
    const t = a.title.replace(/^[>»›•\-–\s]+/, "").trim();
    if (/^zawiadomieni[ea]\s+o\s+sesjach/i.test(t)) {
      section = "sessions";
      continue;
    }
    if (/^komisje\s+rady/i.test(t)) {
      section = "commissions";
      currentKomisjaKadencjaYear = 0;
      currentKomisjaName = "";
      continue;
    }
    if (/^projekty\s+uchwa[łl]/i.test(t)) {
      section = "projekty";
      continue;
    }
    if (/^(protoko[łl]y\s+z\s+sesji|prace\s+rady|plan\s+pracy|burmistrz|prawo\s+lokalne|statut\s+gminy|uchwa[łl]y\s+rady|zarz[aą]dzenia|interpelacje|dy[żz]ury\s+radnych|o[śs]wiadczenia\s+maj[aą]tkowe|urz[aą]d\s+miasta)/i.test(t)) {
      section = "";
      continue;
    }

    if (section === "projekty") {
      if (/^sesj[ai]\b/i.test(t)) {
        const pd = parseDateFromText(t);
        if (pd?.iso) projektyByIso.set(pd.iso, a.url);
      }
      continue;
    }

    const km = t.match(kadencjaRx);
    if (km) {
      const startYear = Number(km[1]);
      if (section === "sessions") {
        if (!bestSession || startYear > bestSession.startYear) {
          bestSession = { startYear, url: a.url, title: t };
        }
      } else if (section === "commissions") {
        currentKomisjaKadencjaYear = startYear;
        currentKomisjaName = "";
      }
      continue;
    }

    if (section === "commissions" && currentKomisjaKadencjaYear > 0) {
      if (/^komisj[ae]\s+/i.test(t) && !/zawiadomieni/i.test(t)) {
        currentKomisjaName = t;
      } else if (/zawiadomieni[ea]\s+o\s+posiedzeniach\s+komisj/i.test(t)) {
        const list = komisjeByYear.get(currentKomisjaKadencjaYear) || [];
        list.push({ url: a.url, komisja: currentKomisjaName });
        komisjeByYear.set(currentKomisjaKadencjaYear, list);
      }
    }
  }

  const targets = [];
  if (bestSession) targets.push({ url: bestSession.url, komisja: "" });
  if (komisjeByYear.size > 0) {
    const latestYear = Math.max(...komisjeByYear.keys());
    const komTargets = komisjeByYear.get(latestYear) || [];
    for (const kt of komTargets.slice(0, 10)) {
      targets.push(kt);
    }
  }

  console.log(`[INFO] ${source.code}: wykryto cele kadencji -> sesje=${bestSession ? bestSession.url : "brak"}, komisje=${Math.max(0, targets.length - (bestSession ? 1 : 0))}, projektyUchwal=${projektyByIso.size}`);

  const collected = [];
  const seenUrls = new Set();
  const biuletynSource = { ...source, mode: "biuletyn_net_articles" };

  for (let i = 0; i < targets.length; i += 4) {
    const batch = targets.slice(i, i + 4);
    const pages = await Promise.all(batch.map((tgt) => fetchPage(tgt.url, 10000)));
    batch.forEach((tgt, idx) => {
      const p = pages[idx];
      if (!p?.ok || !p.html) return;
      const items = extractItemsFromHtml(p.html, biuletynSource, { baseUrl: p.finalUrl });
      for (const it of items) {
        if (seenUrls.has(it.u)) continue;
        seenUrls.add(it.u);
        if (tgt.komisja && !/komisj/i.test(it.t)) {
          it.t = `${it.t} (${tgt.komisja})`;
        }
        if (!tgt.komisja && !/komisj/i.test(it.t)) {
          const sesIso = it.iso || parseDateFromText(it.t)?.iso || "";
          if (sesIso && projektyByIso.has(sesIso)) {
            it.docsUrl = projektyByIso.get(sesIso);
            it.docsLabel = "Druki na sesję";
          }
        }
        collected.push(it);
      }
    });
  }

  return collected;
}

function extractMiedzylesieMeetingsFromPage(rawHtml, source, pageUrl) {
  const cleanHtml = stripChromeSections(rawHtml);
  const withBreaks = cleanHtml
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article)|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const lines = withBreaks
    .split(/\r?\n/)
    .map((l) => decodeHtml(l))
    .filter((l) => l.length >= 12 && l.length <= 320);

  const items = [];
  const dateTimeRx = /(?<!\d)(\d{1,2})\.(\d{1,2})\.(20\d{2})(?:\s*r\.?)?(?:[^\d\n]{0,22}(?:godz\.?|godzinie|o\s+godz\.?)\s*([01]?\d|2[0-3])[:.]([0-5]\d))?/gi;

  for (const rawLine of lines) {
    if (!/(sesj|komisj|posiedzeni)/i.test(rawLine)) continue;
    if (/^(powr[oó]t|terminy\s+posiedze[ńn]\s*[-–])/i.test(rawLine)) continue;

    const matches = Array.from(rawLine.matchAll(dateTimeRx));
    if (!matches.length) continue;

    const baseLine = rawLine.replace(/^[>»›•\s]+/, "").replace(/^\d+\.\s*/, "").trim();
    const subjectPart = baseLine
      .replace(/(?:odbywa[ćc]\s+si[ęe]\s+b[ęe]d[ąa]|odb[ęe]dzie\s+si[ęe]\s+w\s+dniu|w\s+dniu)?\s*\d{1,2}\.\d{1,2}\.20\d{2}[\s\S]*$/i, "")
      .replace(/[\s–-]+$/, "")
      .trim();

    matches.forEach((m, idx) => {
      const dd = pad(m[1]);
      const mm = pad(m[2]);
      const yyyy = m[3];
      const time = m[4] && m[5] ? `${pad(m[4])}:${m[5]}` : "";
      const iso = `${yyyy}-${mm}-${dd}`;
      const dLabel = time ? `${dd}.${mm}.${yyyy} ${time}` : `${dd}.${mm}.${yyyy}`;

      let title = subjectPart || baseLine;
      if (!isScheduledMeetingTitle(title)) {
        title = /^komisj/i.test(title) ? `Posiedzenie: ${title}` : `Posiedzenie — ${title}`;
      }
      if (!hasFullYearDate(title)) {
        title = `${title} (${dLabel})`;
      }

      const uniqueUrl = `${pageUrl}#${iso}-${idx}-${items.length}`;
      items.push({
        id: makeItemId(source.code, `${iso}|${title}`),
        s: source.code,
        d: dLabel,
        iso,
        t: title,
        summary: "",
        u: uniqueUrl
      });
    });
  }

  return items;
}

async function fetchMiedzylesieTerminy(sitemapHtml, source, baseUrl) {
  const anchors = extractAnchorsInOrder(sitemapHtml, baseUrl);

  let bestRada = null;
  let bestKomisje = null;
  for (const a of anchors) {
    const mRada = a.title.match(/terminy\s+posiedze[ńn]\s+rady\s+miejskiej\D*(20\d{2})/i);
    if (mRada) {
      const yr = Number(mRada[1]);
      if (!bestRada || yr > bestRada.year) bestRada = { year: yr, url: a.url };
      continue;
    }
    const mKom = a.title.match(/terminy\s+posiedze[ńn]\s+komisji\s+rady\D*(20\d{2})/i);
    if (mKom) {
      const yr = Number(mKom[1]);
      if (!bestKomisje || yr > bestKomisje.year) bestKomisje = { year: yr, url: a.url };
    }
  }

  const yearPages = [];
  if (bestRada) yearPages.push(bestRada.url);
  if (bestKomisje && (!bestRada || bestKomisje.year >= bestRada.year)) {
    if (!yearPages.includes(bestKomisje.url)) yearPages.push(bestKomisje.url);
  }

  const monthUrls = [];
  const seenMonth = new Set();
  for (const yp of yearPages) {
    const p = await fetchPage(yp, 10000);
    if (!p?.ok || !p.html) continue;
    const links = extractAnchorsInOrder(p.html, p.finalUrl);
    for (const l of links) {
      if (seenMonth.has(l.url) || l.url === p.finalUrl) continue;
      if (/terminy[-\s]+posiedze[ńn]/i.test(l.title + " " + l.url)) {
        seenMonth.add(l.url);
        monthUrls.push(l.url);
        if (monthUrls.length >= 3) break;
      }
    }
  }

  const collected = [];
  const pages = await Promise.all(monthUrls.slice(0, 3).map((u) => fetchPage(u, 10000)));
  pages.forEach((p) => {
    if (!p?.ok || !p.html) return;
    collected.push(...extractMiedzylesieMeetingsFromPage(p.html, source, p.finalUrl));
  });

  return collected;
}

async function fetchSource(source) {
  if (!source?.url) return null;
  const mode = String(source.mode || "auto").toLowerCase();
  if (mode === "esesja") {
    const cached = esesjaBySource[source.code];
    if (cached && Array.isArray(cached.items) && cached.items.length > 0) {
      const cleaned = cached.items
        .filter((it) => /\/posiedzenie\//i.test(String(it?.u || "")))
        .map((it) => ({
          ...it,
          t: normalizeItemTitle(it.t, it.u),
          summary: it.summary ? cleanSummaryText(decodeHtml(it.summary)) : ""
        }))
        .filter((it) => !isJunkTitle(it.t));
      console.log(`[CACHE-ESESJA] ${source.code}: ${cleaned.length} wpisów (z docs/data/esesja-cache.json)`);
      return cleaned;
    }
  }
  const page = await fetchPage(source.url, 12000);
  if (!page.ok || !page.html) {
    console.warn(`[WARN] ${source.code}: ${page.error || "brak HTML"} (${page.finalUrl})`);
    return null;
  }

  let extracted;
  if (mode === "biuletyn_net_kadencja") {
    extracted = await fetchBiuletynNetKadencja(page.html, source, page.finalUrl);
  } else if (mode === "miedzylesie_terminy") {
    extracted = await fetchMiedzylesieTerminy(page.html, source, page.finalUrl);
  } else {
    extracted = extractItemsFromHtml(page.html, source, { baseUrl: page.finalUrl });
  }

  if (/bip\.powiat\.klodzko\.pl/i.test(page.finalUrl)) {
    const subItems = await fetchPowiatSubsections(page.html, source);
    const merged = new Map();
    for (const it of [...subItems, ...extracted]) {
      if (!merged.has(it.u)) merged.set(it.u, it);
    }
    extracted = Array.from(merged.values());
  }

  if (Array.isArray(source.subUrls) && source.subUrls.length > 0) {
    const subItems = await fetchSubUrls(source, page.finalUrl);
    const merged = new Map();
    for (const it of [...subItems, ...extracted]) {
      if (!merged.has(it.u)) merged.set(it.u, it);
    }
    extracted = Array.from(merged.values()).slice(0, 50);
  }

  if (extracted.length === 0) {
    const bodyHtml = stripChromeSections(page.html);
    const bodyText = stripTags(bodyHtml).slice(0, 260);
    const tables = (bodyHtml.match(/<table\b/gi) || []).length;
    const onclicks = (bodyHtml.match(/\bonclick=/gi) || []).length;
    const hints = [];
    if (/__NEXT_DATA__|__NUXT__|window\.__/i.test(page.html)) hints.push("SSR-JSON");
    if (/application\/json|application\/ld\+json/i.test(page.html)) hints.push("script-JSON");
    if (/\/api\/|wp-json|rejestr/i.test(page.html)) hints.push("API/rejestr");
    const apiUrls = Array.from(
      new Set((page.html.match(/https?:\/\/[^"'\\\s<>]+\/api\/[^"'\\\s<>]+|\/api\/[a-z0-9/_-]+/gi) || []))
    ).slice(0, 4);

    console.warn(
      `[DIAG] ${source.code}: 0 wpisów (html=${page.html.length} B, bodyHtml=${bodyHtml.length} B, table=${tables}, onclick=${onclicks}, hints=[${hints.join(",")}], finalUrl=${page.finalUrl})`
    );
    if (apiUrls.length) {
      console.warn(`[DIAG-API] ${source.code}: ${apiUrls.join(" | ")}`);
    }
    console.warn(`[DIAG-TEXT] ${source.code}: ${bodyText || "(pusty tekst poza nav/footer)"}`);
  } else {
    const withDate = extracted.filter((x) => hasFullYearDate(x.d)).length;
    const preview = extracted.slice(0, 2).map((x) => `"${x.t.slice(0, 45)}"`).join(" | ");
    console.log(`[OK] ${source.code}: ${extracted.length} wpisów (z datą: ${withDate}) -> ${preview}`);
  }
  return extracted;
}

async function enrichMissingDatesAndSummaries(items, cachedByUrl, sourceModeByCode) {
  const DEFAULT_MAX_PER_SOURCE = 15;
  const perSourceCount = new Map();
  const candidates = [];

  for (const it of items) {
    const cached = cachedByUrl.get(it.u);
    if (cached) {
      const cachedIso = cached.iso || parseDateFromText(cached.d)?.iso || "";
      const curIso = it.iso || parseDateFromText(it.d)?.iso || "";
      if (!hasFullYearDate(it.d) && hasFullYearDate(cached.d)) {
        it.d = cached.d;
        it.iso = cachedIso;
      } else if (!hasTimePart(it.d) && hasTimePart(cached.d) && (!curIso || cachedIso === curIso)) {
        it.d = cached.d;
        it.iso = cachedIso || it.iso;
      }
      if (!it.summary && cached.summary && !looksLikePersonOnly(cached.summary) && !isJunkSummary(cached.summary)) {
        it.summary = cleanSummaryText(decodeHtml(cached.summary));
      }
      if (!it.docsUrl && cached.docsUrl) {
        it.docsUrl = cached.docsUrl;
        if (cached.docsLabel) it.docsLabel = cached.docsLabel;
      }
    }

    const mode = sourceModeByCode.get(it.s) || "";
    const needsPdf =
      (mode === "biuletyn_net_kadencja" || (mode === "biuletyn_net" && isScheduledMeetingTitle(it.t))) &&
      !/\.pdf(\?|$)/i.test(it.u || "");
    const needsTime = isScheduledMeetingTitle(it.t) && !hasTimePart(it.d);
    const needsSummary = isBareIdentifierTitle(it.t) && (!it.summary || looksLikePersonOnly(it.summary));
    const needsDate = !hasFullYearDate(it.d);

    if (needsDate || needsTime || needsSummary || needsPdf) {
      candidates.push({ it, priority: needsSummary ? 0 : 1 });
    }
  }

  candidates.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    const da = a.it.iso || parseDateFromText(a.it.d)?.iso || parseDateFromText(a.it.t)?.iso || "";
    const db = b.it.iso || parseDateFromText(b.it.d)?.iso || parseDateFromText(b.it.t)?.iso || "";
    return db.localeCompare(da);
  });

  const toFetch = [];
  for (const { it } of candidates) {
    const srcMode = sourceModeByCode.get(it.s) || "";
    const maxForSource = String(it.s || "").toUpperCase().includes("PKL")
      ? 45
      : (srcMode === "biuletyn_net_kadencja" ? 25 : DEFAULT_MAX_PER_SOURCE);
    const cnt = perSourceCount.get(it.s) || 0;
    if (it.u && !/\.pdf(\?|$)/i.test(it.u) && !/\/pliki?\/\d+/i.test(it.u) && !/#20\d{2}-/.test(it.u) && cnt < maxForSource) {
      perSourceCount.set(it.s, cnt + 1);
      toFetch.push(it);
    } else if (!hasFullYearDate(it.d)) {
      it.d = "";
      it.iso = "";
    }
  }

  let resolvedPdfs = 0;
  const CONCURRENCY = 8;
  for (let i = 0; i < toFetch.length; i += CONCURRENCY) {
    const batch = toFetch.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (it) => {
        try {
          const html = await fetchHtml(it.u, 7000);
          if (!html) {
            if (!hasFullYearDate(it.d)) {
              it.d = "";
              it.iso = "";
            }
            return;
          }

          const terminDate = isScheduledMeetingTitle(it.t) ? extractMeetingTerminDate(html, it.t) : null;
          const mDate = terminDate || (!hasFullYearDate(it.d) ? extractMetryczkaDate(html) : null);
          if (mDate) {
            it.d = mDate.label;
            it.iso = mDate.iso;
          } else if (!hasFullYearDate(it.d)) {
            it.d = "";
            it.iso = "";
          }

          const mode = sourceModeByCode.get(it.s) || "";
          if (
            (mode === "biuletyn_net_kadencja" || (mode === "biuletyn_net" && isScheduledMeetingTitle(it.t))) &&
            !/\.pdf(\?|$)/i.test(it.u || "")
          ) {
            const pdfUrl = extractDirectPdfUrl(html, it.u);
            if (pdfUrl) {
              it.u = pdfUrl;
              resolvedPdfs++;
            }
          }

          if (isBareIdentifierTitle(it.t) && (!it.summary || looksLikePersonOnly(it.summary))) {
            const summary = extractSummaryFromHtml(html, it.t, mode);
            if (summary) it.summary = summary;
          }
        } catch {
          if (!hasFullYearDate(it.d)) {
            it.d = "";
            it.iso = "";
          }
        }
      })
    );
  }

  console.log(`[INFO] Sprawdzono metryczki/opisy dla ${toFetch.length} podstron (bezpośrednie PDF: ${resolvedPdfs})`);
}

function getItemYear(it) {
  const iso = it.iso || parseDateFromText(it.d)?.iso || "";
  const m = iso.match(/^(\d{4})-/);
  return m ? Number(m[1]) : 0;
}


function mergeSessionDocs(items) {
  const getJstSuffix = (code) => {
    const m = String(code || "").toUpperCase().match(/-([A-Z]{2,4})$/);
    return m ? m[1] : "";
  };

  // Indeksuj zawiadomienia o sesjach (nie komisjach) po (jst, iso)
  const noticesByKey = new Map();
  for (const it of items) {
    if (!isScheduledMeetingTitle(it.t) || /komisj/i.test(it.t)) continue;
    const jst = getJstSuffix(it.s);
    const iso = parseDateFromText(it.t)?.iso || it.iso || parseDateFromText(it.d)?.iso || "";
    if (!jst || !iso) continue;
    const key = `${jst}|${iso}`;
    if (!noticesByKey.has(key)) noticesByKey.set(key, []);
    noticesByKey.get(key).push(it);
  }

  const out = [];
  for (const it of items) {
    const isBareSessionDocs =
      /^BIP-/i.test(String(it.s || "")) &&
      /^(?:projekty\s+uchwa[łl]\s*[—-]\s*)?sesja\s+\d{1,2}\.\d{1,2}\.20\d{2}r?\.?$/i.test(String(it.t || "").trim());

    if (isBareSessionDocs) {
      const jst = getJstSuffix(it.s);
      const iso = parseDateFromText(it.t)?.iso || it.iso || parseDateFromText(it.d)?.iso || "";
      const key = `${jst}|${iso}`;
      const matchedNotices = noticesByKey.get(key);
      if (matchedNotices && matchedNotices.length > 0) {
        for (const notice of matchedNotices) {
          if (!notice.docsUrl && it.u) {
            notice.docsUrl = it.u;
            notice.docsLabel = "Druki na sesję";
          }
        }
        // Pomijamy zdublowany osobny kafelek z BIP — link do druków jest już podpięty do zawiadomienia
        continue;
      }
      if (!/^projekty\s+uchwa[łl]/i.test(it.t)) {
        it.t = `Projekty uchwał — ${it.t}`;
      }
    }
    out.push(it);
  }
  return out;
}

function buildEvents(items, existingEvents) {
  const seen = new Set();
  const seenTitleDate = new Set();
  const merged = [];

  const pushEvent = (ev) => {
    if (/\/attachments\/\d+\/download\//i.test(String(ev.u || ""))) return;
    const title = normalizeItemTitle(ev.t, ev.u);
    if (!title || title.endsWith("…") || isJunkTitle(title) || !isScheduledMeetingTitle(title)) return;

    const fromTitle = parseDateFromText(title);
    const fromField = parseDateFromText(ev.d);
    let best = fromTitle || fromField;
    if (fromTitle && fromField && fromTitle.iso === fromField.iso && !fromTitle.time && fromField.time) {
      best = fromField;
    }

    const isoKey = best ? best.iso : (ev.iso || "");
    const evYear = Number((isoKey.match(/^(\d{4})-/) || [])[1] || 0);
    if (evYear > 0 && evYear < MIN_FRESH_YEAR) return;
    const urlKey = ev.u || ev.id || `${ev.s}|${title}`;
    const jstKey = (String(ev.s || "").toUpperCase().match(/-([A-Z]{2,4})$/)?.[1]) || String(ev.s || "").toUpperCase();
    const tdKey = `${jstKey}|${title.toLowerCase()}|${isoKey}`;
    if (seen.has(urlKey) || seenTitleDate.has(tdKey)) return;
    seen.add(urlKey);
    seenTitleDate.add(tdKey);

    const evObj = {
      id: ev.u ? makeItemId(ev.s, ev.u) : (ev.id || makeItemId(ev.s, title)),
      s: ev.s,
      k: /komisj/i.test(title) ? "K" : "S",
      d: best ? best.label : (ev.d || ""),
      iso: best ? best.iso : (ev.iso || ""),
      sortKey: best ? best.sortKey : "9999-12-31T00:00",
      t: title,
      u: ev.u || ""
    };
    if (ev.docsUrl) {
      evObj.docsUrl = ev.docsUrl;
      if (ev.docsLabel) evObj.docsLabel = ev.docsLabel;
    }
    merged.push(evObj);
  };

  for (const it of items) {
    if (isScheduledMeetingTitle(String(it.t || ""))) {
      pushEvent(it);
    }
  }

  for (const ev of existingEvents) {
    pushEvent(ev);
  }

  merged.sort((a, b) => String(a.sortKey).localeCompare(String(b.sortKey)));
  return merged.map(({ sortKey, ...rest }) => rest);
}

async function main() {
  const sourceModeByCode = new Map(sources.map((s) => [s.code, String(s.mode || "auto").toLowerCase()]));
  const activeSourceCodes = new Set(sources.map((s) => s.code));

  const cachedByUrl = new Map();
  for (const oldIt of prevItems) {
    if (oldIt?.u && (hasFullYearDate(oldIt.d) || (oldIt.summary && !isJunkSummary(oldIt.summary)))) {
      cachedByUrl.set(oldIt.u, oldIt);
    }
  }

  // Równoległe pobieranie źródeł (po 4 naraz)
  const fetchedBySource = new Map();
  const SOURCE_BATCH = 4;
  for (let i = 0; i < sources.length; i += SOURCE_BATCH) {
    const batch = sources.slice(i, i + SOURCE_BATCH);
    const results = await Promise.all(batch.map((src) => fetchSource(src)));
    batch.forEach((src, idx) => {
      const list = results[idx];
      if (Array.isArray(list) && list.length > 0) {
        fetchedBySource.set(src.code, list);
      }
    });
  }

  const combinedItems = [];
  const itemIdxByKey = new Map();
  const isDedicatedSessionSource = (code) => /^(SES|ES|KOM)-/i.test(String(code || ""));

  for (const [, list] of fetchedBySource) {
    for (const it of list) {
      const key = it.u || it.id;
      if (itemIdxByKey.has(key)) {
        const prevIdx = itemIdxByKey.get(key);
        const prev = combinedItems[prevIdx];
        if (isDedicatedSessionSource(it.s) && !isDedicatedSessionSource(prev.s)) {
          combinedItems[prevIdx] = { ...prev, ...it };
        } else if (!prev.docsUrl && it.docsUrl) {
          prev.docsUrl = it.docsUrl;
          if (it.docsLabel) prev.docsLabel = it.docsLabel;
        }
        continue;
      }
      itemIdxByKey.set(key, combinedItems.length);
      combinedItems.push(it);
    }
  }

  for (const oldIt of prevItems) {
    const key = oldIt.u || oldIt.id;
    if (!activeSourceCodes.has(oldIt.s)) continue;
    if (!hasFullYearDate(oldIt.d)) continue;
    if (itemIdxByKey.has(key) || isJunkTitle(oldIt.t)) continue;
    if (!fetchedBySource.has(oldIt.s)) {
      itemIdxByKey.set(key, combinedItems.length);
      combinedItems.push({
        ...oldIt,
        id: oldIt.u ? makeItemId(oldIt.s, oldIt.u) : oldIt.id,
        t: decodeHtml(oldIt.t),
        summary: oldIt.summary ? cleanSummaryText(decodeHtml(oldIt.summary)) : ""
      });
    }
  }

  await enrichMissingDatesAndSummaries(combinedItems, cachedByUrl, sourceModeByCode);

  const mergedItems = mergeSessionDocs(combinedItems);

  const cleanedItems = mergedItems
    .map((it) => ({
      ...it,
      t: normalizeItemTitle(it.t, it.u),
      summary: it.summary ? cleanSummaryText(decodeHtml(it.summary)) : ""
    }))
    .filter((it) => {
      if (isJunkTitle(it.t)) return false;
      const mode = sourceModeByCode.get(it.s) || "";
      if (mode === "esesja" && !/\/posiedzenie\//i.test(String(it.u || ""))) return false;
      const yr = getItemYear(it);
      if (yr > 0 && yr < MIN_FRESH_YEAR && !isScheduledMeetingTitle(it.t)) {
        return false;
      }
      return true;
    })
    .map((it) => ({
      ...it,
      cat: classifyItemCategory(it)
    }));

  const deduped = [];
  const seenSourceTitle = new Set();
  for (const it of cleanedItems) {
    const k = `${it.s}|${String(it.t || "").trim().toLowerCase()}`;
    if (seenSourceTitle.has(k)) continue;
    seenSourceTitle.add(k);
    deduped.push(it);
  }

  deduped.sort((a, b) => {
    const da = a.iso || parseDateFromText(a.d)?.iso || "";
    const db = b.iso || parseDateFromText(b.d)?.iso || "";
    if (da && db) return db.localeCompare(da);
    if (da) return -1;
    if (db) return 1;
    return 0;
  });

  // Limit per źródło, żeby mniejsze gminy nie zostały wypchnięte przez duże BIP-y
  const countPerSource = new Map();
  const balancedItems = [];
  for (const it of deduped) {
    const c = countPerSource.get(it.s) || 0;
    if (c >= MAX_ITEMS_PER_SOURCE) continue;
    countPerSource.set(it.s, c + 1);
    balancedItems.push(it);
    if (balancedItems.length >= MAX_TOTAL_ITEMS) break;
  }

  const finalEvents = buildEvents(balancedItems, prevEvents);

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
    items: balancedItems,
    events: finalEvents
  };

  fs.writeFileSync(FEED_PATH, JSON.stringify(nextFeed, null, 2) + "\n", "utf8");
  console.log(`Zapisano feed-full.json: items=${balancedItems.length}, events=${finalEvents.length}, updated=${updatedLabel}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
