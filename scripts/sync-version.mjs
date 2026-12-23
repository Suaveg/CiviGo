import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const cfgPath = path.join(root, 'docs', 'version.json');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

const name = String(cfg.name || 'LocalWatch').trim();
const version = String(cfg.version || '1.0.0').trim();
const stage = String(cfg.stage || '').trim();
const fullVersion = stage ? `${version} ${stage}` : version;
const shortLabel = `v${fullVersion}`;
const cacheId = (stage ? `${version}-${stage}` : version)
  .toLowerCase()
  .replace(/[^a-z0-9.-]+/g, '-');
const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

// 1. manifest.json (pod ikoną na pulpicie zostaje sama nazwa, bez numeru wersji)
const manifestPath = path.join(root, 'docs', 'manifest.json');
if (fs.existsSync(manifestPath)) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.name = name;
  manifest.short_name = name;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

// 2. sw.js (zmiana stałej wymusza wykrycie nowej wersji SW przez przeglądarkę)
const swPath = path.join(root, 'docs', 'sw.js');
if (fs.existsSync(swPath)) {
  let sw = fs.readFileSync(swPath, 'utf8');
  const cacheRe = /const\s+CACHE_NAME\s*=\s*['"`][^'"`]+['"`]\s*;/;
  if (cacheRe.test(sw)) {
    sw = sw.replace(cacheRe, `const CACHE_NAME = '${slug}-${cacheId}';`);
    fs.writeFileSync(swPath, sw, 'utf8');
  } else {
    console.warn('Uwaga: nie znaleziono stałej CACHE_NAME w docs/sw.js');
  }
}

// 3. app-meta.js (synchroniczne źródło danych dla UI w index.html, install.html i app.js)
const metaPath = path.join(root, 'docs', 'app-meta.js');
const meta = { name, version, stage, fullVersion, shortLabel, cacheId };
fs.writeFileSync(metaPath, `window.APP_META = ${JSON.stringify(meta, null, 2)};\n`, 'utf8');

// 4. Podbicie ?v=... przy lokalnych zasobach w HTML
for (const file of ['index.html', 'install.html']) {
  const htmlPath = path.join(root, 'docs', file);
  if (!fs.existsSync(htmlPath)) continue;
  let html = fs.readFileSync(htmlPath, 'utf8');
  html = html.replace(
    /(\b(?:href|src)="(?:\.\/)?(?!https?:\/\/|\/\/)[^"?#]+\.(?:css|js|json))\?v=[^"]*"/g,
    `$1?v=${cacheId}"`
  );
  fs.writeFileSync(htmlPath, html, 'utf8');
}

console.log(`Zsynchronizowano: ${name} ${shortLabel} (cacheId: ${cacheId})`);
