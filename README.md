# LocalWatch — Powiat Kłodzki (PWA)

Obywatelska aplikacja webowa (PWA) agregująca informacje samorządowe, alerty, wydarzenia, służby pomocowe oraz dane drogowe dla **Powiatu Kłodzkiego**.

## Tryby i główne funkcje
- **Dla Mieszkańca:** aktualności z BIP, kalendarz (z eksportem `.ics`), drogi i utrzymanie (ZUD), pomoc oraz dzielnicowi.
- **Dla Turysty:** alerty i komunikaty bezpieczeństwa, katalog miejsc i wydarzeń, drogi z parkingami/SPP oraz służby.
- **Mapa drogowa (Leaflet + OSM):** warstwy dróg krajowych i wojewódzkich dla powiatu, pilotażowe warstwy dróg powiatowych i gminnych dla Miasta Nowej Rudy, parkingi oraz opcjonalny podgląd pozycji użytkownika z pomiarem odległości.
- **Osobna konfiguracja:** niezależny wybór obserwowanych gmin dla obu trybów oraz wymuszanie odświeżenia cache PWA w panelu `ⓘ`.

## Struktura projektu
- `docs/` — interfejs PWA (`index.html`, `install.html`, `app.js`, `styles.css`, `sw.js`, `manifest.webmanifest`).
- `docs/data/` — pliki danych (`feed-full.json`, `alerts.json`, `services.json`, `places.json`, `events.json`, `roads.json`, `roads-dk-dw.geojson`, `roads-mnr.geojson`).
- `scripts/` — skrypty budujące dane i korekty (m.in. `build-roads-geojson.mjs`, `mnr-roads-overrides.json`).
- `.github/workflows/` — automatyzacja aktualizacji danych i ręczne budowanie warstw GeoJSON.

## Źródła i uwagi techniczne
- Dane pochodzą z publicznych rejestrów i serwisów (m.in. BIP, IMGW-PIB, GIOŚ, GOPR Sudety, GDDKiA, OpenStreetMap / Overpass API).
- Część źródeł zewnętrznych może okresowo ograniczać ruch z automatów (np. błędy HTTP po stronie dostawcy lub opóźnienia w publikacji).
- Klasyfikacja dróg w OpenStreetMap może wymagać ręcznych korekt w plikach `overrides`.

## Prywatność
Aplikacja nie wymaga logowania. Preferencje zapisywane są lokalnie w przeglądarce, a geolokalizacja jest pobierana wyłącznie na żądanie użytkownika.

## Zastrzeżenie
Projekt ma charakter nieoficjalny i informacyjny — terminy sesji, utrudnienia oraz komunikaty warto potwierdzać w pierwotnych źródłach urzędowych.
