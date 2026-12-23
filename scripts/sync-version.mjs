import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const cfgPath = path.join(root, 'docs', 'version.json');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

const name = String(cfg.name || 'LocalWatch').trim();
const subtitle = String(cfg.subtitle || '').trim();
const version = String(cfg.version || '1.0.0').trim();
const stage = String(cfg.stage || '').trim();
const fullVersion = stage ? `${version} ${stage}` : version;
const shortLabel = `v${fullVersion}`;
const cacheId = (stage ? `${version}-${stage}` : version)
  .toLowerCase()
  .replace(/[^a-z0-9.-]+/g, '-');
const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

// 1. manifest.webmanifest (pod ikoną na pulpicie zostaje sama nazwa short_name)
const manifestPath = path.join(root, 'docs', 'manifest.webmanifest');
if (fs.existsSync(manifestPath)) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.name = subtitle ? `${name} — ${subtitle}` : name;
  manifest.short_name = name;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
} else {
  console.warn('Uwaga: nie znaleziono docs/manifest.webmanifest');
}

// 2. docs/data/config.json
const configPath = path.join(root, 'docs', 'data', 'config.json');
if (fs.existsSync(configPath)) {
  const appCfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  appCfg.version = cacheId;
  fs.writeFileSync(configPath, JSON.stringify(appCfg, null, 2) + '\n', 'utf8');
}

// 3. sw.js (zmiana stałej wymusza wykrycie nowej wersji SW przez przeglądarkę)
const swPath = path.join(root, 'docs', 'sw.js');
if (fs.existsSync(swPath)) {
  let sw = fs.readFileSync(swPath, 'utf8');
  const cacheRe = /const\s+CACHE_NAME\s*=\s*['"`][^'"`]+['"`]\s*;/;
  if (cacheRe.test(sw)) {
    sw = sw.replace(cacheRe, `const CACHE_NAME = "${slug}-${cacheId}";`);
    fs.writeFileSync(swPath, sw, 'utf8');
  } else {
    console.warn('Uwaga: nie znaleziono stałej CACHE_NAME w docs/sw.js');
  }
}

// 4. app-meta.js (synchroniczne źródło danych dla UI w index.html, install.html i app.js)
const metaPath = path.join(root, 'docs', 'app-meta.js');
const meta = { name, subtitle, version, stage, fullVersion, shortLabel, cacheId };
fs.writeFileSync(metaPath, `window.APP_META = ${JSON.stringify(meta, null, 2)};\n`, 'utf8');

// 5. Podbicie ?v=... przy lokalnych zasobach oraz <title> w HTML
for (const file of ['index.html', 'install.html']) {
  const htmlPath = path.join(root, 'docs', file);
  if (!fs.existsSync(htmlPath)) continue;
  let html = fs.readFileSync(htmlPath, 'utf8');
  html = html.replace(
    /(\b(?:href|src)="(?:\.\/)?(?!https?:\/\/|\/\/)[^"?#]+\.(?:css|js|json|webmanifest|png|svg))\?v=[^"]*"/g,
    `$1?v=${cacheId}"`
  );
  const titleText =
    file === 'install.html'
      ? `Zainstaluj ${name}`
      : `${name}${stage ? ` (${stage.toLowerCase()})` : ''}${subtitle ? ` — ${subtitle}` : ''}`;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${titleText}</title>`);
  fs.writeFileSync(htmlPath, html, 'utf8');
}

console.log(`Zsynchronizowano: ${name} ${shortLabel} (cacheId: ${cacheId})`);
