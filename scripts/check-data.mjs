#!/usr/bin/env node
/**
 * LocalWatch — Kontroler martwych linków i świeżości danych (#8.1)
 * Wymaga Node.js 20+ (wbudowany fetch). Zero zewnętrznych zależności.
 *
 * Użycie:
 *   node scripts/check-data.mjs
 *   node scripts/check-data.mjs --strict   (traktuje także ostrzeżenia jako błąd)
 */

import fs from "node:fs";
import path from "node:path";
import { resolveRegion } from "./lib/regions.mjs";

const REGION = resolveRegion();
const DATA_DIR = REGION.dataDir;
const STRICT = process.argv.includes("--strict");

const CONCURRENCY = 6;
const TIMEOUT_MS = 12000;
const USER_AGENT =
  "Mozilla/5.0 (compatible; LocalWatchHealthBot/1.0; +https://github.com/Suaveg/LocalWatch)";

// Domeny, które często blokują automaty (403/429) — traktujemy jako WARN zamiast twardego FAIL
const SOFT_BOT_DOMAINS = [
  "facebook.com",
  "fb.com",
  "instagram.com",
  "google.com",
  "goo.gl",
  "maps.app.goo.gl",
  "esesja.pl",
  "policja.gov.pl"
];

// Kody błędów sieciowych/TLS częste na serwerach urzędowych (przeglądarki zwykle je otwierają, Node.js jest bardziej restrykcyjny)
const SOFT_NETWORK_ERRORS = new Set([
  "TIMEOUT",
  "UND_ERR_SOCKET",
  "ECONNRESET",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN"
]);

// Konfiguracja kontroli świeżości plików danych (godziny)
const FRESHNESS_RULES = [
  { file: "feed-full.json", warnHours: 24, failHours: 72, required: true, minItemsKey: "items" },
  { file: "alerts.json", warnHours: 6, failHours: 24, required: true },
  { file: "esesja-cache.json", warnHours: 36, failHours: 96, required: false },
  { file: "events.json", warnHours: 48, failHours: 168, required: false }
];

// Pliki, z których wyciągamy linki do sprawdzenia
const LINK_SOURCE_FILES = [
  "places.json",
  "services.json",
  "roads.json",
  "solectwa-gnr.json"
];

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return { exists: false, data: null, error: "Brak pliku" };
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return { exists: true, data: JSON.parse(raw), error: null };
  } catch (err) {
    return { exists: true, data: null, error: `Błąd JSON: ${err.message}` };
  }
}

function parseTimestamp(data, filePath) {
  const candidates = [
    data?.updatedAt,
    data?.generatedAt,
    data?.updated_at,
    data?.fetchedAt
  ].filter(Boolean);

  for (const c of candidates) {
    const ms = Date.parse(String(c));
    if (!Number.isNaN(ms)) return { ms, source: String(c) };
  }

  // Próba parsowania polskiego formatu "DD.MM.YYYY HH:MM" z updated_label
  if (typeof data?.updated_label === "string") {
    const m = data.updated_label.match(/(\d{2})\.(\d{2})\.(\d{4})(?:[,\s]+(\d{2}):(\d{2}))?/);
    if (m) {
      const iso = `${m[3]}-${m[2]}-${m[1]}T${m[4] || "00"}:${m[5] || "00"}:00`;
      const ms = Date.parse(iso);
      if (!Number.isNaN(ms)) return { ms, source: data.updated_label };
    }
  }

  // Fallback: mtime pliku
  try {
    const stat = fs.statSync(filePath);
    return { ms: stat.mtimeMs, source: `mtime (${new Date(stat.mtimeMs).toISOString()})` };
  } catch {
    return null;
  }
}

function collectUrls(node, fileName, acc = new Map()) {
  if (!node) return acc;
  if (typeof node === "string") {
    const s = node.trim();
    if (/^https?:\/\//i.test(s)) {
      if (!acc.has(s)) acc.set(s, new Set());
      acc.get(s).add(fileName);
    }
    return acc;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectUrls(item, fileName, acc);
    return acc;
  }
  if (typeof node === "object") {
    for (const val of Object.values(node)) collectUrls(val, fileName, acc);
  }
  return acc;
}

function isSoftDomain(urlStr) {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return SOFT_BOT_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

async function fetchWithTimeout(url, method) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method,
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "pl-PL,pl;q=0.9,en;q=0.5"
      }
    });
    return { ok: true, status: res.status, finalUrl: res.url };
  } catch (err) {
    return { ok: false, error: err?.name === "AbortError" ? "TIMEOUT" : (err?.cause?.code || err?.message || "ERR") };
  } finally {
    clearTimeout(timer);
  }
}

async function checkSingleUrl(url) {
  // Najpierw HEAD (szybciej i lżej)
  let res = await fetchWithTimeout(url, "HEAD");

  // Część serwerów urzędowych odrzuca HEAD (405/403/501/400) — ponawiamy GET
  if (!res.ok || [400, 403, 405, 406, 500, 501].includes(res.status)) {
    res = await fetchWithTimeout(url, "GET");
  }

  const soft = isSoftDomain(url);

  if (!res.ok) {
    const isSoftErr = SOFT_NETWORK_ERRORS.has(res.error) || soft;
    const hint =
      res.error === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" || res.error === "ERR_TLS_CERT_ALTNAME_INVALID"
        ? `${res.error} (błąd certyfikatu SSL po stronie serwera)`
        : res.error === "UND_ERR_SOCKET" || res.error === "ECONNRESET"
          ? `${res.error} (serwer zerwał połączenie / możliwa blokada botów)`
          : res.error;
    return {
      url,
      level: isSoftErr ? "WARN" : "FAIL",
      detail: hint
    };
  }

  if (res.status >= 200 && res.status < 400) {
    return { url, level: "OK", detail: `HTTP ${res.status}` };
  }

  if (res.status === 403 || res.status === 429 || soft) {
    return { url, level: "WARN", detail: `HTTP ${res.status} (możliwa blokada botów)` };
  }

  return { url, level: "FAIL", detail: `HTTP ${res.status}` };
}

async function runPool(items, worker, limit) {
  const results = new Array(items.length);
  let idx = 0;

  async function next() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await worker(items[current]);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

async function main() {
  const nowMs = Date.now();
  const freshnessReport = [];
  const urlMap = new Map();

  let hardErrors = 0;
  let warnings = 0;

  // 1. Kontrola świeżości feedów
  for (const rule of FRESHNESS_RULES) {
    const filePath = path.join(DATA_DIR, rule.file);
    const { exists, data, error } = readJsonSafe(filePath);

    if (!exists) {
      const level = rule.required ? "FAIL" : "WARN";
      if (level === "FAIL") hardErrors++;
      else warnings++;
      freshnessReport.push({ file: rule.file, level, detail: "Brak pliku" });
      continue;
    }

    if (error) {
      hardErrors++;
      freshnessReport.push({ file: rule.file, level: "FAIL", detail: error });
      continue;
    }

    if (rule.minItemsKey && (!Array.isArray(data?.[rule.minItemsKey]) || data[rule.minItemsKey].length === 0)) {
      hardErrors++;
      freshnessReport.push({ file: rule.file, level: "FAIL", detail: `Pusta tablica "${rule.minItemsKey}"` });
      continue;
    }

    const ts = parseTimestamp(data, filePath);
    if (!ts) {
      warnings++;
      freshnessReport.push({ file: rule.file, level: "WARN", detail: "Nie udało się odczytać daty aktualizacji" });
      continue;
    }

    const ageHours = (nowMs - ts.ms) / (1000 * 60 * 60);
    let level = "OK";
    if (ageHours > rule.failHours) {
      level = "FAIL";
      hardErrors++;
    } else if (ageHours > rule.warnHours) {
      level = "WARN";
      warnings++;
    }

    freshnessReport.push({
      file: rule.file,
      level,
      detail: `Wiek: ${ageHours.toFixed(1)} h (${ts.source})`
    });
  }

  // 2. Zbieranie linków z plików statycznych + quickLinks z alerts.json
  for (const fileName of LINK_SOURCE_FILES) {
    const filePath = path.join(DATA_DIR, fileName);
    const { exists, data, error } = readJsonSafe(filePath);
    if (!exists) {
      warnings++;
      freshnessReport.push({ file: fileName, level: "WARN", detail: "Brak pliku do skanowania linków" });
      continue;
    }
    if (error) {
      hardErrors++;
      freshnessReport.push({ file: fileName, level: "FAIL", detail: error });
      continue;
    }
    collectUrls(data, fileName, urlMap);
  }

  const alertsRes = readJsonSafe(path.join(DATA_DIR, "alerts.json"));
  if (alertsRes.data?.quickLinks) {
    collectUrls(alertsRes.data.quickLinks, "alerts.json (quickLinks)", urlMap);
  }

  // 3. Sprawdzanie unikalnych URL-i
  const uniqueUrls = Array.from(urlMap.keys());
  console.log(`Sprawdzam ${uniqueUrls.length} unikalnych linków (równoległość: ${CONCURRENCY})...`);

  const linkResults = await runPool(uniqueUrls, checkSingleUrl, CONCURRENCY);
  const failedLinks = [];
  const warnedLinks = [];

  for (const r of linkResults) {
    const files = Array.from(urlMap.get(r.url) || []).join(", ");
    if (r.level === "FAIL") {
      hardErrors++;
      failedLinks.push({ ...r, files });
    } else if (r.level === "WARN") {
      warnings++;
      warnedLinks.push({ ...r, files });
    }
  }

  // 4. Raport w konsoli i w GitHub Actions Step Summary
  const lines = [];
  lines.push(`## LocalWatch — Raport świeżości danych i linków (${REGION.name}, #8.1)`);
  lines.push("");
  lines.push("### 1. Świeżość plików danych");
  lines.push("| Plik | Status | Szczegóły |");
  lines.push("| :--- | :---: | :--- |");
  for (const f of freshnessReport) {
    const icon = f.level === "OK" ? "✅ OK" : f.level === "WARN" ? "⚠️ WARN" : "❌ FAIL";
    lines.push(`| \`${f.file}\` | ${icon} | ${f.detail} |`);
  }

  lines.push("");
  lines.push(`### 2. Dostępność linków (sprawdzono: ${uniqueUrls.length})`);
  lines.push(`- ✅ Sprawne: **${uniqueUrls.length - failedLinks.length - warnedLinks.length}**`);
  lines.push(`- ⚠️ Ostrzeżenia (403/429/timeout): **${warnedLinks.length}**`);
  lines.push(`- ❌ Martwe / błędy: **${failedLinks.length}**`);

  if (failedLinks.length) {
    lines.push("");
    lines.push("#### ❌ Martwe linki do naprawy");
    for (const l of failedLinks) {
      lines.push(`- **${l.detail}** — ${l.url} *(plik: ${l.files})*`);
    }
  }

  if (warnedLinks.length) {
    lines.push("");
    lines.push("#### ⚠️ Ostrzeżenia (wymagają ręcznego sprawdzenia lub blokują boty)");
    for (const l of warnedLinks) {
      lines.push(`- **${l.detail}** — ${l.url} *(plik: ${l.files})*`);
    }
  }

  const reportMd = lines.join("\n") + "\n";
  console.log("\n" + reportMd);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, reportMd, "utf8");
  }

  if (hardErrors > 0 || (STRICT && warnings > 0)) {
    console.error(`Zakończono z błędami: FAIL=${hardErrors}, WARN=${warnings}`);
    process.exit(1);
  }

  console.log(`Kontrola zakończona pomyślnie (FAIL=0, WARN=${warnings}).`);
}

main().catch((err) => {
  console.error("Nieoczekiwany błąd kontrolera:", err);
  process.exit(1);
});
