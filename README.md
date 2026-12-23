# LocalWatch

Aplikacja PWA z aktualnościami z lokalnych BIP-ów i platformy eSesja, terminarzem sesji i komisji oraz informacjami lokalnymi dla Powiatu Kłodzkiego (tryb Mieszkaniec / Turysta).

## Wersjonowanie i nazwa aplikacji
Nazwę aplikacji, podtytuł oraz numer wersji zmienia się wyłącznie w pliku `docs/version.json`. Skrypt `scripts/sync-version.mjs` (uruchamiany automatycznie przez GitHub Actions) aktualizuje na tej podstawie:
- `docs/manifest.webmanifest`
- `docs/config.json`
- `docs/sw.js` (`CACHE_NAME`)
- `docs/app-meta.js`
- parametry `?v=...` i tagi `<title>` w `docs/index.html` oraz `docs/install.html`
