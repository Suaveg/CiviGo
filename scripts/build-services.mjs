import fs from "node:fs/promises";
import path from "node:path";

const SERVICES_FILE = path.resolve("docs/data/services.json");
const BASE_ORIGIN = "https://klodzko.policja.gov.pl";

const ENTRY_URLS = [
  `${BASE_ORIGIN}/dkl/kontakt/twoj-dzielnicowy`
];

const MAX_PAGES = 60;
const MAX_DEPTH = 3;

const RANK_NAME_RE =
  /(?:^|[^A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż])((?:aspirant\s+sztabowy|starszy\s+aspirant|młodszy\s+aspirant|aspirant|sierżant\s+sztabowy|starszy\s+sierżant|sierżant|starszy\s+posterunkowy|posterunkowy|podkomisarz|komisarz|st\.?\s*post\.|post\.|sierż\.?\s*szt(?:ab)?\.|st\.?\s*sierż\.|sierż\.|asp\.?\s*szt(?:ab)?\.|st\.?\s*asp\.|mł\.?\s*asp\.|asp\.|podkom\.|kom\.)\s+([A-ZĄĆĘŁŃÓŚŹŻ][A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż-]{1,24})\s+([A-ZĄĆĘŁŃÓŚŹŻ][A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż-]{1,30}))/gi;

const NON_NAME_RE =
  /^(policji|policja|komisariat\w*|komend\w*|posterun\w*|rejon\w*|powiat\w*|gmin\w*|miast\w*|ul\.?|tel\.?|kom\.?|adres|wydział|dzielnicow\w*)$/i;

const PHONE_RE =
  /(?:\+48[\s-]?)?(?:47[\s-]?\d{2,3}[\s-]?\d{2,3}[\s-]?\d{2}|[5-8]\d{2}[\s-]?\d{3}[\s-]?\d{3}|74[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2})/g;

const UNIT_RULES = [
  {
    id: "KP-NOWA-RUDA",
    re: /(komisariat\w*\s+policji\s+w\s+nowej\s+rudzie|posterun\w*\s+policji\s+w\s+radkowie|nowa\s+ruda|nowej\s+rud|gmina\s+nowa\s+ruda|radk[oó]w|słupiec|drogosław|ludwikowic|jug[oó]w|bożk[oó]w|ścinawk|wambierzyc|karł[oó]w|tłumacz[oó]w|wolib[oó]rz|przyg[oó]rz|dzikowiec|bartnic|świerk)/i
  },
  {
    id: "KP-BYSTRZYCA",
    re: /(komisariat\w*\s+policji\s+w\s+bystrzycy|posterun\w*\s+policji\s+w\s+międzylesiu|bystrzyc[aąey]\s+kłodzk|międzyles|długopol|gorzan[oó]w|międzyg[oó]rz|domaszk[oó]w|wilkan[oó]w|bobosz[oó]w|stary\s+walisz[oó]w|idzik[oó]w|pławnic)/i
  },
  {
    id: "KP-KUDOWA",
    re: /(komisariat\w*\s+policji\s+w\s+kudowie|kudow[aąey]|lewin\s+kłodzk|czermn|pstrążn|bukowin\w*\s+kłodzk|jeleni[oó]w|kulin\s+kłodzk|dańcz[oó]w|tasz[oó]w)/i
  },
  {
    id: "KP-POLANICA",
    re: /(komisariat\w*\s+policji\s+w\s+polanicy|posterun\w*\s+policji\s+w\s+(?:dusznikach|szczytnej)|polanic[aąey]|dusznik|szczytn[aąey]|zieleniec|bator[oó]w|łężyc|chociesz[oó]w|wolany|sokołówk)/i
  },
  {
    id: "KP-LADEK",
    re: /(komisariat\w*\s+policji\s+w\s+lądku|posterun\w*\s+policji\s+w\s+stroniu|lądek|lądk[au]|stroni[ae]\s+śl|trzebieszowic|radoch[oó]w|st[oó]jk[oó]w|konrad[oó]w|bolesław[oó]w|stara\s+morawa|sienna|bielice|gosz[oó]w|strachocin)/i
  },
  {
    id: "KPP-KLODZKO",
    re: /(komend\w*\s+powiatow\w*\s+policji\s+w\s+kłodzku|miasto\s+kłodzko|gmina\s+kłodzko|kłodzk[auo]|żelazn|krosnowic|bierkowic|wojciechowic|jaszkow|szalej[oó]w|ołdrzychowic|stary\s+wielisław|gorzuch[oó]w|piszkowic|wojb[oó]rz|podzamek|boguszyn|ławic)/i
  }
];

async function fetchPage(url, timeoutMs = 13000) {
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

function extractMainHtml(html) {
  const raw = String(html || "");
  const mainMatch =
    raw.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) ||
    raw.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const body = mainMatch ? mainMatch[1] : raw;
  return body
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<aside[\s\S]*?<\/aside>/gi, " ");
}

function htmlToLines(html) {
  return decodeHtml(
    String(html || "")
      .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/td|\/th|\/section|\/article)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function getPageTitle(html) {
  const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  return decodeHtml(String(h1 || title || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function extractCandidateLinks(html, baseUrl, pdfCollector) {
  const out = [];
  const matches = String(html || "").matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi);
  for (const m of matches) {
    const href = m[1].trim();
    const label = decodeHtml(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (!href || /^mailto:|^tel:|^javascript:/i.test(href)) continue;

    let abs = "";
    let pathLower = "";
    try {
      const u = new URL(href, baseUrl);
      if (u.origin !== BASE_ORIGIN) continue;
      u.hash = "";
      pathLower = u.pathname.toLowerCase();
      abs = u.href;
    } catch {
      continue;
    }

    if (/\.pdf$/i.test(pathLower)) {
      if (pdfCollector && /dzielnicow|rejon/i.test(`${abs} ${label}`) && pdfCollector.length < 10) {
        pdfCollector.push(abs);
      }
      continue;
    }
    if (/\.(jpg|jpeg|png|webp|doc|docx|xls|xlsx|zip)$/i.test(pathLower)) continue;
    if (/\/aktualnosci\/|\/poszukiwani|\/praca\/|\/bip\/|print=1|drukuj/i.test(abs)) continue;

    const isPrecinctSection =
      pathLower.includes("/twoj-dzielnicowy") ||
      pathLower.includes("/dzielnicow");

    if (isPrecinctSection) {
      out.push({ url: abs, label });
    }
  }
  return out;
}

function digitsOnly(phone) {
  return String(phone || "").replace(/\D/g, "").replace(/^48(?=\d{9}$)/, "");
}

function formatPlPhone(raw) {
  const d = digitsOnly(raw);
  if (d.length !== 9) return "";
  if (d.startsWith("47")) return `${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
  if (d.startsWith("74")) return `${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 7)} ${d.slice(7)}`;
  return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
}

function pickBestPhone(text, excludedDigits = new Set()) {
  const rawPhones = Array.from(String(text || "").matchAll(PHONE_RE)).map((m) => m[0]);
  const valid = [];
  for (const p of rawPhones) {
    const d = digitsOnly(p);
    if (d.length !== 9) continue;
    if (excludedDigits.has(d)) continue;
    valid.push({ d, formatted: formatPlPhone(d), isMobile: /^[5678]/.test(d) && !d.startsWith("74") });
  }
  const mobile = valid.find((v) => v.isMobile);
  if (mobile) return mobile.formatted;
  return valid[0]?.formatted || "";
}

function normalizeName(raw) {
  return String(raw || "")
    .replace(/\s+/g, " ")
    .replace(/\.(?=[A-ZĄĆĘŁŃÓŚŹŻ])/g, ". ")
    .trim();
}

function detectUnitId(contextText, pageTitle, pageUrl) {
  const ordered = [pageTitle, pageUrl, contextText];
  for (const src of ordered) {
    const t = String(src || "");
    if (!t) continue;
    for (const rule of UNIT_RULES) {
      if (rule.id === "KPP-KLODZKO") continue;
      if (rule.re.test(t)) return rule.id;
    }
  }
  const combined = `${pageTitle} ${pageUrl} ${contextText}`;
  if (UNIT_RULES[UNIT_RULES.length - 1].re.test(combined)) return "KPP-KLODZKO";
  return null;
}

function cleanAreaSnippet(rawBlock, officerName) {
  let s = String(rawBlock || "")
    .replace(officerName, " ")
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, " ")
    .replace(PHONE_RE, " ")
    .replace(/\b(?:tel\.?|kom\.?|e-?mail|adres|pokój|pok\.?|fax|kontakt)\s*:?/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const rejonMatch = s.match(/(Rejon\s+(?:służbowy\s+)?nr\s*\d+[^]*)/i);
  if (rejonMatch) s = rejonMatch[1];

  const ulMatch = s.match(/((?:ulice|miejscowości|teren|obszar|ul\.)\s*:?[^]*)/i);
  if (!rejonMatch && ulMatch) s = ulMatch[1];

  s = s.replace(/^[,.:;\-–—\s]+/, "").trim();
  if (s.length > 200) s = `${s.slice(0, 197).replace(/[\s,;:-]+$/, "")}…`;
  return s;
}

function parseOfficersFromPage(html, pageUrl, stationDigits) {
  const title = getPageTitle(html);
  const mainHtml = extractMainHtml(html);
  const lines = htmlToLines(mainHtml);
  const text = lines.join("\n");

  const matches = Array.from(text.matchAll(RANK_NAME_RE));
  if (!matches.length) return { officers: [], sampleText: text.replace(/\s+/g, " ").slice(0, 260) };

  const officers = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const fullName = m[1];
    const firstName = m[2];
    const lastName = m[3];

    if (!/^[A-ZĄĆĘŁŃÓŚŹŻ]/.test(firstName) || !/^[A-ZĄĆĘŁŃÓŚŹŻ]/.test(lastName)) continue;
    if (NON_NAME_RE.test(firstName) || NON_NAME_RE.test(lastName)) continue;

    const startIdx = m.index ?? 0;
    const prevContext = text.slice(Math.max(0, startIdx - 55), startIdx);
    if (/(komendant|zastępc|naczelnik|kierownik|rzecznik|oficer\s+prasow)/i.test(prevContext)) {
      continue;
    }

    const nextIdx =
      i + 1 < matches.length
        ? (matches[i + 1].index ?? text.length)
        : Math.min(text.length, startIdx + 700);
    const blockStart = Math.max(0, startIdx - 90);
    const blockEnd = Math.min(nextIdx, startIdx + 650);
    const block = text.slice(blockStart, blockEnd);

    const name = normalizeName(fullName);
    const phone = pickBestPhone(block, stationDigits);
    const area = cleanAreaSnippet(block, fullName);
    const unitId = detectUnitId(block, title, pageUrl);

    if (!unitId) continue;
    officers.push({
      unitId,
      name,
      area,
      phone,
      url: pageUrl
    });
  }

  return { officers, sampleText: text.replace(/\s+/g, " ").slice(0, 260) };
}

async function main() {
  const rawJson = await fs.readFile(SERVICES_FILE, "utf8");
  const services = JSON.parse(rawJson);

  if (!Array.isArray(services.units)) {
    throw new Error("Brak tablicy units w docs/data/services.json");
  }

  const stationDigits = new Set(
    services.units.map((u) => digitsOnly(u.stationPhone)).filter(Boolean)
  );
  stationDigits.add("478752222");
  stationDigits.add("478752333");

  const visited = new Set();
  const queue = ENTRY_URLS.map((url) => ({ url, depth: 0 }));
  const discoveredLinks = [];
  const pdfLinks = [];
  const collected = [];
  let diagSample = "";

  while (queue.length > 0 && visited.size < MAX_PAGES) {
    const { url, depth } = queue.shift();
    if (visited.has(url)) continue;
    visited.add(url);

    const page = await fetchPage(url);
    if (!page.ok) {
      console.warn(`[SERVICES][WARN] ${url}: HTTP ${page.status || page.error}`);
      continue;
    }

    const { officers, sampleText } = parseOfficersFromPage(page.text, page.url, stationDigits);
    collected.push(...officers);
    if ((!diagSample || depth >= 1) && sampleText && diagSample.length < 40) {
      diagSample = `[${page.url}] ${sampleText}`;
    } else if (depth === 1 && sampleText && !diagSample.includes("rejon")) {
      diagSample = `[${page.url}] ${sampleText}`;
    }

    if (depth < MAX_DEPTH) {
      const links = extractCandidateLinks(page.text, page.url, pdfLinks);
      for (const l of links) {
        if (discoveredLinks.length < 20 && !discoveredLinks.includes(l.url)) {
          discoveredLinks.push(l.url);
        }
        if (!visited.has(l.url)) {
          queue.push({ url: l.url, depth: depth + 1 });
        }
      }
    }

    await new Promise((r) => setTimeout(r, 150));
  }

  const byUnit = new Map();
  for (const off of collected) {
    const key = off.name
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z]+/g, "");
    if (!byUnit.has(off.unitId)) byUnit.set(off.unitId, new Map());
    const unitMap = byUnit.get(off.unitId);

    const prev = unitMap.get(key);
    if (!prev) {
      unitMap.set(key, {
        name: off.name,
        area: off.area,
        phone: off.phone,
        url: off.url
      });
    } else {
      if (!prev.phone && off.phone) prev.phone = off.phone;
      if ((off.area || "").length > (prev.area || "").length) prev.area = off.area;
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  let totalOfficers = 0;
  let updatedUnits = 0;
  let changed = false;

  for (const unit of services.units) {
    const parsedMap = byUnit.get(unit.id);
    const parsedList = parsedMap
      ? Array.from(parsedMap.values()).sort((a, b) => a.name.localeCompare(b.name, "pl"))
      : [];

    if (parsedList.length > 0) {
      const prevStr = JSON.stringify(unit.precinctOfficers || []);
      const nextStr = JSON.stringify(parsedList);
      if (prevStr !== nextStr) {
        unit.precinctOfficers = parsedList;
        unit.verifiedAt = today;
        changed = true;
      }
      updatedUnits++;
      totalOfficers += parsedList.length;
      console.log(`[SERVICES][INFO] ${unit.id}: dzielnicowi=${parsedList.length}`);
    } else {
      console.log(
        `[SERVICES][INFO] ${unit.id}: brak nowych wpisów (zachowano=${(unit.precinctOfficers || []).length})`
      );
    }
  }

  if (totalOfficers === 0) {
    console.warn(
      `[SERVICES][DIAG] Odwiedzono=${visited.size}, linki=[${discoveredLinks.slice(0, 8).join(", ")}], pdf=[${pdfLinks.slice(0, 4).join(", ")}]`
    );
    if (diagSample) console.warn(`[SERVICES][DIAG-TEXT] ${diagSample}`);
  }

  if (changed) {
    services.updatedAt = today;
    await fs.writeFile(SERVICES_FILE, JSON.stringify(services, null, 2) + "\n", "utf8");
    console.log(
      `[SERVICES][OK] Zapisano services.json: jednostki=${updatedUnits}/${services.units.length}, dzielnicowi=${totalOfficers}`
    );
  } else {
    console.log(
      `[SERVICES][OK] Bez zmian w services.json (odwiedzono=${visited.size}, wykryto=${totalOfficers})`
    );
  }
}

main().catch((err) => {
  console.error("[SERVICES][FATAL]", err);
  process.exit(1);
});
