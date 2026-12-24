import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const SOURCES_PATH = path.resolve("docs/data/sources.json");
const CACHE_PATH = path.resolve("docs/data/esesja-cache.json");

const TARGET_MODES = new Set(["esesja", "posiedzenia"]);

const MONTHS_PL = {
  stycznia: 1, lutego: 2, marca: 3, kwietnia: 4, maja: 5, czerwca: 6,
  lipca: 7, sierpnia: 8, września: 9, wrzesnia: 9, października: 10,
  pazdziernika: 10, listopada: 11, grudnia: 12
};

const IGNORE_TITLE_REGEX = /^(strona główna|menu|kontakt|szukaj|wyszukaj|więcej|zobacz wszystkie|czytaj więcej.*|przejdź do.*|archiwum|mapa strony|mapa serwisu|deklaracja dostępności|polityka prywatności.*|bip|esesja|posiedzenia\.pl|kliknij,\s*aby dowiedzieć się więcej\.?|zaloguj|logowanie|rejestracja|powrót|dalej|poprzednia|następna|do góry|drukuj|szczegóły|pokaż więcej.*|rozwiń|zwiń|wyczyść filtr|wszystkie|\d+)$/i;

function pad(n) {
  return String(n).padStart(2, "0");
}

function makeItemId(sourceCode, keyText) {
  const hash = crypto
    .createHash("sha1")
    .update(String(keyText || ""))
    .digest("hex")
    .slice(0, 12);
  return `${sourceCode}-${hash}`;
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&oacute;/g, "ó")
    .replace(/&Oacute;/g, "Ó")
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
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, (m) => (/<(?:main|article|table)\b/i.test(m) ? m : " "))
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, (m) => (/<(?:main|article|table)\b/i.test(m) ? m : " "));
}

function resolveUrl(href, baseUrl) {
  try {
    const clean = String(href || "").trim();
    if (!clean || clean.startsWith("#") || /^(javascript|mailto|tel):/i.test(clean)) return "";
    return new URL(clean, baseUrl).href;
  } catch {
    return "";
  }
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
  const tm = s.match(/(?:godz\.?\s*|godzinie\s+|g\.?\s*|o\s+|,\s*|\s)\b([01]?\d|2[0-3]):([0-5]\d)\b/i);
  if (tm) time = `${pad(tm[1])}:${tm[2]}`;

  const iso = `${year}-${pad(month)}-${pad(day)}`;
  const label = time ? `${pad(day)}.${pad(month)}.${year} ${time}` : `${pad(day)}.${pad(month)}.${year}`;
  return { iso, label, year };
}

function isCloudflareChallenge(html) {
  const s = String(html || "");
  if (!s || s.length < 200) return true;
  return /<title>\s*(?:just a moment\.\.\.|cierpliwo[śs]ci\.\.\.)\s*<\/title>|checking your browser|cf-browser-verification|cdn-cgi\/challenge-platform|attention required!\s*\|\s*cloudflare/i.test(s);
}

function extractPageTitle(html) {
  const m = String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? decodeHtml(m[1]).slice(0, 80) : "(brak title)";
}

function extractItems(rawHtml, source, baseUrl) {
  const mode = String(source.mode || "esesja").toLowerCase();
  const html = stripChromeSections(rawHtml);
  const results = [];
  const seenUrls = new Set();
  const seenTitles = new Set();

  const anchorRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = anchorRegex.exec(html)) !== null) {
    const rawHref = match[1];
    const title = stripTags(match[2]);

    if (!title || title.length < 4 || title.length > 260) continue;
    if (IGNORE_TITLE_REGEX.test(title)) continue;

    const url = resolveUrl(rawHref, baseUrl);
    if (!url || seenUrls.has(url)) continue;

    const titleKey = title.toLowerCase();
    if (seenTitles.has(titleKey)) continue;

    if (mode === "esesja") {
      if (/redakt\.pl|atlas\.esesja\.pl|\/logowanie|\/rejestracja|\/kadencje/i.test(url)) continue;
      if (!/(posiedzeni|sesj|uchwal|transmisj|glosowani|rada|komisj|interpelacj|dokument)/i.test(url + " " + title)) {
        continue;
      }
    } else if (mode === "posiedzenia") {
      if (/^https?:\/\/(?:www\.)?posiedzenia\.pl\/?(?:politykaprywatnosci\.html|deklaracja|$)/i.test(url)) continue;
      if (!/(sesj|uchwal|transmisj|glosowani|komisj|interpelacj|rada|action=|stream|video)/i.test(url + " " + title)) {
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
}

// Dedykowany odczyt dla posiedzenia.tv (SPA: kliknięcia w Kalendarz, Posiedzenia, Interpelacje)
async function fetchPosiedzeniaViaPlaywright(browser, src) {
  const context = await browser.newContext({
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    locale: "pl-PL",
    timezoneId: "Europe/Warsaw",
    viewport: { width: 1366, height: 900 },
    extraHTTPHeaders: {
      "Accept-Language": "pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7"
    }
  });
  const page = await context.newPage();

  const collectSectionRecords = async (sectionName) => {
    return await page.evaluate((sec) => {
      const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
      const skipRx = /^(aktualne posiedzenie|transmisja|kalendarz|głosowania|posiedzenia|interpelacje|rozwiń|zwiń|wyczyść filtr|wszystkie|szukana fraza.*|posiedzenia\.pl|polityka prywatności.*|deklaracja dostępności|kliknij,\s*aby dowiedzieć się więcej\.?|kadencja\s+\d{4}.*|lp\s+głosowanie.*|brak danych|lista głosowań.*|202\d)$/i;

      const out = [];
      const seen = new Set();

      const addCandidate = (rawText, href = "") => {
        const text = clean(rawText)
          .replace(/\b(Rozwiń|Zwiń)\b/gi, "")
          .replace(/\s+/g, " ")
          .trim();
        if (!text || text.length < 8 || text.length > 260) return;
        if (skipRx.test(text)) return;
        if (/^polityka prywatności|deklaracja dostępności|posiedzenia\.pl$/i.test(text)) return;

        const key = text.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        out.push({ section: sec, text, href: href || "" });
      };

      // 1. Nagłówki akordeonów, kart, wiersze tabel i elementy list (poza stopką)
      const selectors = [
        "h1, h2, h3, h4",
        "[class*='header'], [class*='title'], [class*='session'], [class*='meeting'], [class*='event'], [class*='interpel']",
        "table tbody tr",
        "li"
      ];
      for (const sel of selectors) {
        document.querySelectorAll(sel).forEach((el) => {
          if (el.closest("footer")) return;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return;
          // Pomiń lewe menu nawigacyjne (zwykle x < 240 i krótki tekst)
          const txt = clean(el.innerText);
          if (rect.left < 230 && txt.length < 28) return;
          const link = el.querySelector("a[href]")?.href || (el.tagName === "A" ? el.href : "");
          if (/(20\d{2}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[.-]\d{1,2}[.-]20\d{2}|sesj|posiedzeni|komisj|interpelacj|zapytani)/i.test(txt)) {
            addCandidate(txt, link);
          }
        });
      }

      // 2. Fallback: czyste linie z innerText głównej strony
      const lines = String(document.body?.innerText || "").split(/\r?\n/).map(clean).filter(Boolean);
      for (const line of lines) {
        if (/(20\d{2}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[.-]\d{1,2}[.-]20\d{2})/.test(line) &&
            /(sesj|posiedzeni|komisj|interpelacj|zapytani|rada|obrady)/i.test(line)) {
          addCandidate(line, "");
        }
      }

      return out;
    }, sectionName);
  };

  try {
    const res = await page.goto(src.url, { waitUntil: "domcontentloaded", timeout: 25000 });
    try {
      await page.waitForLoadState("networkidle", { timeout: 8000 });
    } catch {}
    await page.waitForTimeout(1500);

    const status = res ? res.status() : 0;
    try {
      const cookieBtn = page.getByText(/Akceptuj/i).first();
      if ((await cookieBtn.count()) > 0) {
        await cookieBtn.click({ timeout: 2000 });
        await page.waitForTimeout(400);
      }
    } catch {}
    const allRaw = [];

    // Zbierz z widoku startowego (np. lista sesji z głosowań)
    allRaw.push(...(await collectSectionRecords("Start")));

    // Klikaj kolejno w sekcje w lewym menu: Kalendarz, Posiedzenia, Interpelacje
        const tabsToClick = ["Posiedzenia", "Kalendarz", "Głosowania", "Interpelacje"];
    for (const tabLabel of tabsToClick) {
      try {
        const locator = page.getByText(tabLabel, { exact: true }).first();
        if ((await locator.count()) > 0) {
          await locator.click({ timeout: 4000 });
          await page.waitForTimeout(2200);
          try {
            await page.waitForLoadState("networkidle", { timeout: 5000 });
          } catch {}

          // Specyficzny parser dla "Lista posiedzeń" (wiersze z datą, godziną i tytułem sesji)
          const posRows = await page.evaluate((sec) => {
            const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
            const out = [];
            const seen = new Set();
            document.querySelectorAll("div, tr, li, article").forEach((el) => {
              if (el.closest("footer")) return;
              const txt = clean(el.innerText);
              if (txt.length < 18 || txt.length > 320) return;
              const m = txt.match(/(20\d{2}[-.]\d{2}[-.]\d{2})\s*(?:godzina\s*)?([01]?\d:[0-5]\d)?\s+([A-ZŁŚŻŹĆŃÓ][^\n]{6,180})/);
              if (!m) return;
              if (!/(sesj|posiedzeni|komisj|rada|obrady)/i.test(txt)) return;
              const iso = m[1].replace(/\./g, "-");
              const time = m[2] || "";
              const title = clean(m[3]).replace(/\s+(?:SESJA|KOMISJA)\s+RADY\s+.*$/i, "").trim() || clean(m[3]);
              const key = `${iso}|${title.toLowerCase()}`;
              if (seen.has(key)) return;
              seen.add(key);
              out.push({
                section: sec,
                text: time ? `${title} (${iso} ${time})` : `${title} (${iso})`,
                href: ""
              });
            });
            return out.slice(0, 25);
          }, tabLabel);

          if (posRows.length > 0) {
            allRaw.push(...posRows);
          } else {
            const secItems = await collectSectionRecords(tabLabel);
            allRaw.push(...secItems);
          }
        }
      } catch (err) {
        console.warn(`[WARN] ${src.code} zakładka "${tabLabel}": ${err.message}`);
      }
    }

    const items = [];
    const seenKeys = new Set();
    const baseUrl = page.url() || src.url;

    const cleanPosTitle = (rawText, iso) => {
      let t = String(rawText || "").replace(/\s+/g, " ").trim();
      // Usuń powtarzający się ogon z datą, typem i statusem (np. "2026-09-14 Interpelacja Zamknięte")
      if (iso) {
        t = t.replace(new RegExp(`\s+${iso.replace(/-/g, "[-.]")}\s+(?:Interpelacja|Zapytanie)\s+(?:Zamkni[eę]te|Otwarte)\s*$`, "i"), "");
      }
      t = t.replace(/\s+(?:Interpelacja|Zapytanie)\s+(?:Zamkni[eę]te|Otwarte)\s*$/i, "");
      // Jeśli tytuł ma format "Temat. Imię Nazwisko YYYY-MM-DD", odetnij sam ogon z datą
      t = t.replace(/\s+(20\d{2}[-.]\d{2}[-.]\d{2})\s*$/, "");
      return t.trim();
    };

    for (const rec of allRaw) {
      const parsedDate = parseDateFromText(rec.text);
      const isInterpelacja = rec.section === "Interpelacje" || /interpelacj|zapytani/i.test(rec.text);
      const isSession = /sesj|posiedzeni|komisj/i.test(rec.text);
      if (!parsedDate && !isInterpelacja && !isSession) continue;

      let title = cleanPosTitle(rec.text, parsedDate?.iso || "");
      if (isInterpelacja && !/^interpelacj/i.test(title)) {
        title = `Interpelacja: ${title}`;
      }
      if (title.length > 200) title = `${title.slice(0, 197)}...`;

      const statusMatch = String(rec.text || "").match(/\b(Zamkni[eę]te|Otwarte)\b/i);
      const summaryParts = [];
      if (rec.section && rec.section !== "Start") summaryParts.push(`posiedzenia.tv • ${rec.section}`);
      if (statusMatch) summaryParts.push(statusMatch[1]);

      const dedupKey = `${parsedDate ? parsedDate.iso : ""}|${title.toLowerCase()}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      const safeHref =
        rec.href && !/^https?:\/\/(?:www\.)?posiedzenia\.pl\/?(?:politykaprywatnosci|deklaracja|$)/i.test(rec.href)
          ? rec.href
          : baseUrl;

      items.push({
        id: makeItemId(src.code, `${safeHref}|${dedupKey}`),
        s: src.code,
        d: parsedDate ? parsedDate.label : "",
        iso: parsedDate ? parsedDate.iso : "",
        t: title,
        summary: summaryParts.join(" • "),
        u: safeHref
      });
    }

    items.sort((a, b) => String(b.iso || "").localeCompare(String(a.iso || "")));
    const trimmed = items.slice(0, 35);

    if (trimmed.length > 0) {
      return { ok: true, items: trimmed, method: "playwright-posiedzenia", status };
    }
    return { ok: false, items: [], method: "playwright-posiedzenia", status, error: `0 wpisów po przejściu zakładek (HTTP ${status})` };
  } catch (err) {
    return { ok: false, items: [], method: "playwright-posiedzenia", status: 0, error: err.message };
  } finally {
    await context.close();
  }
}

// Poziom 1: szybki curl z pełnymi nagłówkami przeglądarkowymi
async function fetchViaCurl(url) {
  try {
    const { stdout } = await execFileAsync(
      "curl",
      [
        "-sSL",
        "--compressed",
        "--max-time", "15",
        "-H", "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "-H", "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "-H", "Accept-Language: pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7",
        "-H", "Upgrade-Insecure-Requests: 1",
        "-w", "\n__HTTP_CODE__:%{http_code}",
        url
      ],
      { maxBuffer: 8 * 1024 * 1024 }
    );
    const marker = "\n__HTTP_CODE__:";
    const idx = stdout.lastIndexOf(marker);
    const code = idx >= 0 ? Number(stdout.slice(idx + marker.length).trim()) : 0;
    const html = idx >= 0 ? stdout.slice(0, idx) : stdout;
    if (code >= 200 && code < 300 && !isCloudflareChallenge(html)) {
      return { ok: true, html, method: "curl", status: code };
    }
    return { ok: false, html: null, method: "curl", status: code, error: code === 403 ? "HTTP 403 (CF)" : `HTTP ${code}` };
  } catch (err) {
    return { ok: false, html: null, method: "curl", status: 0, error: err.message };
  }
}

// Poziom 2: playwright-extra + stealth (dla eSesji)
async function fetchViaPlaywright(browser, url) {
  const context = await browser.newContext({
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    locale: "pl-PL",
    timezoneId: "Europe/Warsaw",
    viewport: { width: 1366, height: 768 },
    extraHTTPHeaders: {
      "Accept-Language": "pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7"
    }
  });
  const page = await context.newPage();

  try {
    const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 });
    let html = await page.content();

    if (isCloudflareChallenge(html)) {
      await page.waitForTimeout(7000);
      try {
        await page.waitForLoadState("networkidle", { timeout: 8000 });
      } catch {}
      html = await page.content();
    }

    const status = res ? res.status() : 0;
    const cf = isCloudflareChallenge(html);
    if (!cf && html.length > 500) {
      return { ok: true, html, finalUrl: page.url() || url, method: "playwright-stealth", status };
    }
    return {
      ok: false,
      html: null,
      finalUrl: page.url() || url,
      method: "playwright-stealth",
      status,
      error: `CF/HTTP ${status} (len=${html.length}, title="${extractPageTitle(html)}")`
    };
  } catch (err) {
    return { ok: false, html: null, finalUrl: url, method: "playwright-stealth", status: 0, error: err.message };
  } finally {
    await context.close();
  }
}

async function main() {
  if (!fs.existsSync(SOURCES_PATH)) {
    console.error("Brak pliku docs/data/sources.json");
    process.exit(1);
  }

  const allSources = JSON.parse(fs.readFileSync(SOURCES_PATH, "utf8"));
  const targetSources = allSources.filter((s) => TARGET_MODES.has(String(s.mode || "").toLowerCase()));

  const prevCache = fs.existsSync(CACHE_PATH)
    ? JSON.parse(fs.readFileSync(CACHE_PATH, "utf8"))
    : { bySource: {} };
  const prevBySource = prevCache.bySource || {};

  console.log(`[INFO] Źródła eSesja/posiedzenia do pobrania: ${targetSources.length}`);

  let browser = null;
  let playwrightTried = false;

  async function ensureBrowser() {
    if (browser || playwrightTried) return browser;
    playwrightTried = true;
    try {
      const { chromium } = await import("playwright-extra");
      const { default: StealthPlugin } = await import("puppeteer-extra-plugin-stealth");
      chromium.use(StealthPlugin());
      browser = await chromium.launch({
        headless: true,
        args: ["--disable-blink-features=AutomationControlled", "--no-sandbox"]
      });
      console.log("[INFO] Uruchomiono playwright-extra + stealth");
    } catch (err) {
      console.warn(`[WARN] playwright-extra niedostępny (${err.message}), próba zwykłego playwright…`);
      try {
        const { chromium } = await import("playwright");
        browser = await chromium.launch({
          headless: true,
          args: ["--disable-blink-features=AutomationControlled", "--no-sandbox"]
        });
      } catch (err2) {
        console.warn(`[WARN] Playwright niedostępny: ${err2.message}`);
      }
    }
    return browser;
  }

  const nextBySource = {};
  let okCount = 0;
  let fallbackCount = 0;

  for (const src of targetSources) {
    const nowIso = new Date().toISOString();
    const mode = String(src.mode || "").toLowerCase();

    if (mode === "posiedzenia") {
      const b = await ensureBrowser();
      if (b) {
        const res = await fetchPosiedzeniaViaPlaywright(b, src);
        if (res.ok && res.items.length > 0) {
          okCount++;
          nextBySource[src.code] = {
            ok: true,
            method: res.method,
            count: res.items.length,
            updatedAt: nowIso,
            items: res.items
          };
          const sample = res.items.slice(0, 2).map((x) => `"${x.t.slice(0, 48)}"`).join(" | ");
          console.log(`[OK] ${src.code} (${res.method}): ${res.items.length} wpisów -> ${sample}`);
          continue;
        }
        var lastError = res.error || "0 wpisów";
        var lastMethod = res.method;
      } else {
        var lastError = "Playwright niedostępny";
        var lastMethod = "playwright-posiedzenia";
      }
    } else {
      let fetched = await fetchViaCurl(src.url);
      if (!fetched.ok) {
        const b = await ensureBrowser();
        if (b) {
          fetched = await fetchViaPlaywright(b, src.url);
        }
      }

      if (fetched.ok && fetched.html) {
        const items = extractItems(fetched.html, src, fetched.finalUrl || src.url);
        if (items.length > 0) {
          okCount++;
          nextBySource[src.code] = {
            ok: true,
            method: fetched.method,
            count: items.length,
            updatedAt: nowIso,
            items
          };
          console.log(`[OK] ${src.code} (${fetched.method}): ${items.length} wpisów`);
          continue;
        }
        fetched.error = `0 wpisów po parsowaniu (HTTP ${fetched.status}, len=${fetched.html.length}, title="${extractPageTitle(fetched.html)}")`;
      }
      var lastError = fetched.error || "0 wpisów";
      var lastMethod = fetched.method;
    }

    const prev = prevBySource[src.code];
    const cleanPrevItems = Array.isArray(prev?.items)
      ? prev.items.filter((it) => !/^https?:\/\/(?:www\.)?posiedzenia\.pl\/?(?:politykaprywatnosci|deklaracja|$)/i.test(String(it?.u || "")))
      : [];
    if (cleanPrevItems.length > 0) {
      fallbackCount++;
      nextBySource[src.code] = {
        ...prev,
        ok: false,
        lastError,
        lastAttemptAt: nowIso
      };
      console.warn(`[CACHE] ${src.code}: użyto zapisanych ${prev.items.length} wpisów (${lastError})`);
    } else {
      nextBySource[src.code] = {
        ok: false,
        method: lastMethod,
        count: 0,
        lastError,
        lastAttemptAt: nowIso,
        items: []
      };
      console.warn(`[FAIL] ${src.code}: ${lastError}`);
    }
  }

  if (browser) await browser.close();

  const payload = {
    updatedAt: new Date().toISOString(),
    stats: {
      total: targetSources.length,
      ok: okCount,
      cachedFallback: fallbackCount,
      failed: targetSources.length - okCount - fallbackCount
    },
    bySource: nextBySource
  };

  fs.writeFileSync(CACHE_PATH, JSON.stringify(payload, null, 2) + "\n", "utf8");
  console.log(`[DONE] Zapisano esesja-cache.json: ok=${okCount}/${targetSources.length}, fallback=${fallbackCount}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
