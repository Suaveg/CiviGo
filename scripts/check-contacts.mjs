#!/usr/bin/env node
/**
 * LocalWatch — Okresowa weryfikacja sołtysów, zarządców dróg i dyspozytur (#8.2)
 * Wymaga Node.js 20+ (wbudowany fetch). Zero zewnętrznych zależności.
 *
 * Sprawdza:
 *  1. docs/data/solectwa-gnr.json — czy nazwiska sołtysów i ich numery telefonów
 *     nadal widnieją na oficjalnej stronie Gminy Nowa Ruda.
 *  2. docs/data/roads.json — czy zapisane numery telefonów zarządców dróg
 *     i całodobowych dyspozytur nadal występują na ich oficjalnych stronach.
 *
 * Użycie:
 *   node scripts/check-contacts.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { resolveRegion } from "./lib/regions.mjs";

const REGION = resolveRegion();
const DATA_DIR = REGION.dataDir;

const TIMEOUT_MS = 15000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function readJson(relName) {
  const full = path.join(DATA_DIR, relName);
  if (!fs.existsSync(full)) return null;
  return JSON.parse(fs.readFileSync(full, "utf8"));
}

const NAMED_ENTITIES = {
  nbsp: " ",
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  oacute: "ó",
  Oacute: "Ó",
  ndash: "-",
  mdash: "-",
  shy: ""
};

function stripHtml(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&([a-zA-Z]+);/g, (m, name) => (name in NAMED_ENTITIES ? NAMED_ENTITIES[name] : m))
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeText(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l")
    .replace(/\s+/g, " ")
    .trim();
}

function digitsOnly(str) {
  return String(str || "").replace(/\D/g, "");
}

function normalizePhoneVariants(rawPhone) {
  const d = digitsOnly(rawPhone);
  if (!d) return [];
  const variants = new Set([d]);
  // Usuń polski prefiks +48 / 48 jeśli numer ma 11 cyfr
  if (d.length === 11 && d.startsWith("48")) {
    variants.add(d.slice(2));
  }
  // Numer stacjonarny z 0 na początku (np. 074...)
  if (d.length === 10 && d.startsWith("0")) {
    variants.add(d.slice(1));
  }
  // Ostatnie 7 cyfr dla numerów 9-cyfrowych stacjonarnych (gdy strona podaje np. bez kierunkowego 74)
  if (d.length === 9 && !/^[5-8]/.test(d)) {
    variants.add(d.slice(2));
  }
  return Array.from(variants);
}

function extractPhoneCandidatesFromText(text) {
  // Wyciąga ciągi przypominające polskie numery telefonów (5-12 cyfr z opcjonalnymi spacjami/myślnikami/nawiasami)
  const matches = text.match(/(?:\+?48[\s.-]?)?(?:\(?\d{2,3}\)?[\s.-]?)?\d{2,3}[\s.-]?\d{2,3}[\s.-]?\d{2,3}/g) || [];
  const found = new Set();
  for (const m of matches) {
    const d = digitsOnly(m);
    if (d.length >= 5 && d.length <= 12) {
      found.add(d);
      if (d.length === 11 && d.startsWith("48")) found.add(d.slice(2));
      if (d.length === 10 && d.startsWith("0")) found.add(d.slice(1));
    }
  }
  return found;
}

function pageContainsPhone(pageText, pageDigitsJoined, rawPhone) {
  const variants = normalizePhoneVariants(rawPhone);
  if (!variants.length) return true;
  const candidates = extractPhoneCandidatesFromText(pageText);
  for (const v of variants) {
    if (candidates.has(v)) return true;
    // Fallback: sprawdź w tekście po usunięciu spacji/myślników/nawiasów
    if (v.length >= 5 && pageDigitsJoined.includes(v)) return true;
  }
  return false;
}

async function fetchPage(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "pl-PL,pl;q=0.9,en;q=0.5"
      }
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: `HTTP ${res.status}`, text: "" };
    }
    const html = await res.text();
    const text = stripHtml(html);
    return { ok: true, status: res.status, error: null, text };
  } catch (err) {
    const code = err?.name === "AbortError" ? "TIMEOUT" : (err?.cause?.code || err?.message || "ERR");
    return { ok: false, status: 0, error: code, text: "" };
  } finally {
    clearTimeout(timer);
  }
}

async function verifySolectwa() {
  const solectwaFile = REGION.roadsGeo?.solectwa || "solectwa-gnr.json";
  const data = readJson(solectwaFile);
  if (!data || !Array.isArray(data.villages)) {
    return { status: "SKIP", note: "Brak pliku docs/data/solectwa-gnr.json", rows: [], mismatches: 0 };
  }

  const url = data.sourceUrl || "https://gmina.nowaruda.pl/artykuly/solectwa-1";
  console.log(`Pobieram listę sołtysów: ${url}`);
  const res = await fetchPage(url);

  if (!res.ok) {
    return {
      status: "WARN",
      note: `Nie udało się pobrać strony źródłowej (${res.error}) — pominięto porównanie.`,
      rows: [],
      mismatches: 0
    };
  }

  const normPage = normalizeText(res.text);
  const compactDigits = res.text.replace(/[\s\-().\/]/g, "");
  const rows = [];
  let mismatches = 0;

  for (const v of data.villages) {
    const issues = [];
    const leader = String(v.leader || "").trim();
    // Wyciągnij nazwisko (ostatni człon, z pominięciem ew. skrótów)
    const parts = leader.split(/\s+/).filter(Boolean);
    const surname = parts.length ? parts[parts.length - 1] : "";

    if (surname && !normPage.includes(normalizeText(surname))) {
      issues.push(`brak nazwiska "${surname}"`);
    }

    const phones = [v.mobile, v.phone].filter(Boolean);
    for (const p of phones) {
      if (!pageContainsPhone(res.text, compactDigits, p)) {
        issues.push(`brak tel. ${p}`);
      }
    }

    if (issues.length) {
      mismatches++;
      rows.push({
        village: v.village,
        leader,
        status: "⚠️ ROZBIEŻNOŚĆ",
        detail: issues.join("; ")
      });
    } else {
      rows.push({
        village: v.village,
        leader,
        status: "✅ OK",
        detail: "Nazwisko i numer zgodne ze stroną"
      });
    }
  }

  return {
    status: mismatches > 0 ? "DIFF" : "OK",
    note: `Sprawdzono ${data.villages.length} sołectw na ${url}`,
    rows,
    mismatches
  };
}

async function verifyRoadManagers() {
  const data = readJson("roads.json");
  if (!data || !Array.isArray(data.managers)) {
    return { status: "SKIP", note: "Brak pliku docs/data/roads.json", rows: [], mismatches: 0 };
  }

  const rows = [];
  let mismatches = 0;

  for (const m of data.managers) {
    const name = m.name || m.id || "Zarządca";
    const phone = String(m.phone || "").trim();
    const url = String(m.verifyUrl || m.url || "").trim();

    if (m.skipVerify || !phone || !url) {
      rows.push({
        name,
        phone: phone || "—",
        status: "ℹ️ POMINIĘTO",
        detail: m.skipVerify ? "Pominięto zgodnie z konfiguracją (skipVerify)" : "Brak URL lub numeru telefonu"
      });
      continue;
    }

    console.log(`Sprawdzam zarządcę: ${name} (${url})`);
    const res = await fetchPage(url);

    if (!res.ok) {
      rows.push({
        name,
        phone,
        status: "⚠️ POMINIĘTO",
        detail: `Nie udało się pobrać strony (${res.error})`
      });
      continue;
    }

    const compactDigits = res.text.replace(/[\s\-().\/]/g, "");
    // Jeśli w polu phone jest kilka numerów (np. rozdzielonych "/" lub ","), sprawdź każdy
    const phoneParts = phone.split(/[\/,;]+/).map((s) => s.trim()).filter((s) => digitsOnly(s).length >= 5);
    const missing = phoneParts.filter((p) => !pageContainsPhone(res.text, compactDigits, p));

    if (missing.length === 0) {
      rows.push({
        name,
        phone,
        status: "✅ OK",
        detail: `Numer potwierdzony na ${url}`
      });
    } else {
      mismatches++;
      const foundSample = Array.from(extractPhoneCandidatesFromText(res.text))
        .filter((d) => d.length >= 7 && d.length <= 9)
        .slice(0, 4)
        .join(", ");
      rows.push({
        name,
        phone,
        status: "⚠️ ROZBIEŻNOŚĆ",
        detail: `Nie znaleziono: ${missing.join(", ")} na ${url}${foundSample ? ` (na stronie wykryto m.in.: ${foundSample})` : ""}`
      });
    }
  }

  return {
    status: mismatches > 0 ? "DIFF" : "OK",
    note: `Sprawdzono ${data.managers.length} zarządców dróg`,
    rows,
    mismatches
  };
}

async function main() {
  const sol = await verifySolectwa();
  const mgr = await verifyRoadManagers();

  const lines = [];
  lines.push(`## LocalWatch — Weryfikacja sołtysów i zarządców dróg (${REGION.name}, #8.2)`);
  lines.push("");

  // 1. Sołtysi
  lines.push("### 1. Sołtysi Gminy Nowa Ruda (`solectwa-gnr.json`)");
  lines.push(sol.note);
  lines.push("");
  if (sol.rows.length) {
    const diffs = sol.rows.filter((r) => r.status !== "✅ OK");
    if (diffs.length) {
      lines.push("| Sołectwo | Sołtys | Status | Szczegóły |");
      lines.push("| :--- | :--- | :---: | :--- |");
      for (const r of diffs) {
        lines.push(`| ${r.village} | ${r.leader} | ${r.status} | ${r.detail} |`);
      }
    } else {
      lines.push(`✅ Wszystkie **${sol.rows.length}** sołectwa zgodne z oficjalną stroną gminy.`);
    }
  }

  lines.push("");

  // 2. Zarządcy dróg
  lines.push("### 2. Zarządcy dróg i dyspozytury (`roads.json`)");
  lines.push(mgr.note);
  lines.push("");
  if (mgr.rows.length) {
    lines.push("| Zarządca | Zapisany tel. | Status | Szczegóły |");
    lines.push("| :--- | :--- | :---: | :--- |");
    for (const r of mgr.rows) {
      lines.push(`| ${r.name} | ${r.phone} | ${r.status} | ${r.detail} |`);
    }
  }

  const reportMd = lines.join("\n") + "\n";
  console.log("\n" + reportMd);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, reportMd, "utf8");
  }

  const totalMismatches = sol.mismatches + mgr.mismatches;
  if (totalMismatches > 0) {
    console.error(`Wykryto ${totalMismatches} rozbieżności w danych kontaktowych — sprawdź raport.`);
    process.exit(1);
  }

  console.log("Weryfikacja kontaktów zakończona pomyślnie (0 rozbieżności).");
}

main().catch((err) => {
  console.error("Nieoczekiwany błąd weryfikacji:", err);
  process.exit(1);
});
