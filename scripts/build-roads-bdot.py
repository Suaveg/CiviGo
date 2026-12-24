import io
import json
import os
import tempfile
import time
import zipfile
from pathlib import Path

import geopandas as gpd
import requests
from shapely.geometry import LineString, MultiLineString

OUT_DK_DW = Path("docs/data/roads-dk-dw.geojson")
OUT_MNR = Path("docs/data/roads-mnr.geojson")

# Oficjalna paczka GUGiK BDOT10k (schemat 2021) dla Powiatu Kłodzkiego (TERYT 0208)
BDOT_URLS = [
    "https://bdot-proxy.suaveg12.workers.dev/bdot10k/schemat2021/SHP/02/0208_SHP.zip",
    "https://bdot-proxy.suaveg12.workers.dev/bdot10k/schemat2021/GPKG/02/0208_GPKG.zip",
    "https://github.com/Suaveg/LocalWatch/releases/download/bdot-0208/0208_SHP.zip",
]

PAVED_SURFACES = {
    "masa bitumiczna",
    "beton",
    "kostka kamienna",
    "kostka prefabrykowana",
    "płyty betonowe",
    "bruk",
    "tłuczeń",
}


def pick_col(columns, candidates):
    lower_map = {c.lower(): c for c in columns}
    for cand in candidates:
        if cand.lower() in lower_map:
            return lower_map[cand.lower()]
    return None


def norm_str(val):
    if val is None:
        return ""
    s = str(val).strip()
    return "" if s.lower() in ("nan", "none", "null") else s


def download_bdot_zip():
    headers = {"User-Agent": "LocalWatch-PowiatKlodzki/1.0"}
    retry_delays = [15, 30, 60]
    last_err = None

    for url in BDOT_URLS:
        for attempt in range(1, len(retry_delays) + 1):
            try:
                print(f"[BDOT][INFO] Pobieram paczkę (próba {attempt}/{len(retry_delays)}): {url}")
                r = requests.get(url, headers=headers, timeout=360)
                r.raise_for_status()
                size_mb = len(r.content) / (1024 * 1024)
                print(f"[BDOT][OK] Pobrano {size_mb:.1f} MB")
                return r.content
            except Exception as e:
                last_err = e
                print(f"[BDOT][WARN] Błąd pobierania {url} (próba {attempt}): {e}")
                if attempt < len(retry_delays):
                    wait = retry_delays[attempt - 1]
                    print(f"[BDOT][INFO] Czekam {wait} s przed kolejną próbą...")
                    time.sleep(wait)

    raise RuntimeError(f"Nie udało się pobrać paczki BDOT10k: {last_err}")


def load_layers_from_zip(zip_bytes, tmpdir):
    zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
    names = zf.namelist()

    # 1. Wariant SHP (szukamy OT_SKJZ_L.shp i OT_ADJA_A.shp)
    skjz_shp = next((n for n in names if "OT_SKJZ_L" in n.upper() and n.lower().endswith(".shp")), None)
    adja_shp = next((n for n in names if "OT_ADJA_A" in n.upper() and n.lower().endswith(".shp")), None)

    if skjz_shp and adja_shp:
        for n in names:
            up = n.upper()
            if "OT_SKJZ_L" in up or "OT_ADJA_A" in up:
                zf.extract(n, tmpdir)
        roads = gpd.read_file(Path(tmpdir) / skjz_shp)
        admins = gpd.read_file(Path(tmpdir) / adja_shp)
        return roads, admins

    # 2. Wariant GPKG (fallback)
    skjz_gpkg = next((n for n in names if "OT_SKJZ_L" in n.upper() and n.lower().endswith(".gpkg")), None)
    adja_gpkg = next((n for n in names if "OT_ADJA_A" in n.upper() and n.lower().endswith(".gpkg")), None)

    if skjz_gpkg and adja_gpkg:
        zf.extract(skjz_gpkg, tmpdir)
        zf.extract(adja_gpkg, tmpdir)
        roads = gpd.read_file(Path(tmpdir) / skjz_gpkg)
        admins = gpd.read_file(Path(tmpdir) / adja_gpkg)
        return roads, admins

    gpkg_file = next((n for n in names if n.lower().endswith(".gpkg")), None)
    if gpkg_file:
        zf.extract(gpkg_file, tmpdir)
        gpkg_path = Path(tmpdir) / gpkg_file
        layers = list(gpd.list_layers(gpkg_path)["name"])
        skjz_layer = next((l for l in layers if "OT_SKJZ_L" in l.upper()), None)
        adja_layer = next((l for l in layers if "OT_ADJA_A" in l.upper()), None)
        if skjz_layer and adja_layer:
            roads = gpd.read_file(gpkg_path, layer=skjz_layer)
            admins = gpd.read_file(gpkg_path, layer=adja_layer)
            return roads, admins


def find_mnr_polygon(admins):
    print("[BDOT][INFO] Kolumny OT_ADJA_A:", list(admins.columns))
    teryt_col = pick_col(admins.columns, ["ID_TERC", "idTerytTerc", "TERYT", "TERC", "KOD_TERC", "JPT_KOD_JE"])
    name_col = pick_col(admins.columns, ["NAZWA", "nazwa", "JPT_NAZWA_"])
    kind_col = pick_col(admins.columns, ["RODZAJ", "rodzaj"])

    # 1. Szukanie po oficjalnym kodzie TERC Miasta Nowej Rudy (0208041 / 020804_1)
    if teryt_col:
        mask = admins[teryt_col].astype(str).str.replace("_", "", regex=False).str.strip() == "0208041"
        matched = admins[mask]
        if len(matched) > 0:
            print(f"[BDOT][OK] Znaleziono granicę MNR po TERC ({teryt_col}=0208041)")
            return matched.geometry.unary_union

    # 2. Fallback: nazwa "Nowa Ruda" + najmniejszy obszar (gmina miejska ma ~37 km², wiejska ~139 km²)
    if name_col:
        mask = admins[name_col].astype(str).str.strip().str.lower() == "nowa ruda"
        matched = admins[mask].copy()
        if kind_col and len(matched) > 1:
            urban = matched[matched[kind_col].astype(str).str.lower().str.contains("miejsk")]
            if len(urban) > 0:
                matched = urban
        if len(matched) > 0:
            matched["_area"] = matched.geometry.area
            matched = matched.sort_values("_area")
            print(f"[BDOT][OK] Znaleziono granicę MNR po nazwie (obszar={round(matched.iloc[0]['_area'] / 1e6, 2)} km²)")
            return matched.iloc[0].geometry

    raise RuntimeError("Nie znaleziono wieloboku Miasta Nowej Rudy w warstwie OT_ADJA_A")


def classify_bdot_category(raw_cat):
    c = norm_str(raw_cat).lower()
    if "krajow" in c:
        return ("national", "gddkia")
    if "wojew" in c:
        return ("regional", "dsdik")
    if "powiat" in c:
        return ("county", "zdp-klodzko")
    if "gmin" in c:
        return ("municipal", "um-nowa-ruda")
    if "wewn" in c:
        return ("internal", "internal")
    return None


def get_road_name(row, name_col):
    name = norm_str(row[name_col]) if name_col else ""
    if name:
        return name
    cecha = norm_str(row["ULI_CECHA"]) if "ULI_CECHA" in row.index else ""
    ul1 = norm_str(row["ULI_NAZW_1"]) if "ULI_NAZW_1" in row.index else ""
    ul2 = norm_str(row["ULI_NAZW_2"]) if "ULI_NAZW_2" in row.index else ""
    return " ".join(p for p in (cecha, ul1, ul2) if p)


def keep_internal_road(row, cat_col, name_col, surf_col):
    if "wewn" not in norm_str(row[cat_col]).lower():
        return True
    if get_road_name(row, name_col):
        return True
    if surf_col and norm_str(row[surf_col]).lower() in PAVED_SURFACES:
        return True
    return False


def extract_lines(geom):
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, LineString):
        return [geom]
    if isinstance(geom, MultiLineString):
        return list(geom.geoms)
    if hasattr(geom, "geoms"):
        out = []
        for g in geom.geoms:
            out.extend(extract_lines(g))
        return out
    return []


def round_coords(line):
    coords = []
    for pt in line.coords:
        lon = round(float(pt[0]), 5)
        lat = round(float(pt[1]), 5)
        if not coords or coords[-1] != [lon, lat]:
            coords.append([lon, lat])
    return coords if len(coords) >= 2 else None


def export_geojson(gdf_2180, out_path, cat_col, ref_col, name_col):
    # Uproszczenie geometrii o 2 metry w EPSG:2180 przed konwersją na WGS84 (lekki plik dla PWA)
    gdf = gdf_2180.copy()
    gdf["geometry"] = gdf.geometry.simplify(2.0, preserve_topology=True)
    gdf_wgs = gdf.to_crs(epsg=4326)

    features = []
    counts = {}

    for _, row in gdf_wgs.iterrows():
        cls = classify_bdot_category(row[cat_col])
        if not cls:
            continue
        cat, manager_id = cls
        ref = norm_str(row[ref_col]) if ref_col else ""
        name = get_road_name(row, name_col)

        for line in extract_lines(row.geometry):
            coords = round_coords(line)
            if not coords:
                continue
            counts[cat] = counts.get(cat, 0) + 1
            features.append({
                "type": "Feature",
                "properties": {
                    "c": cat,
                    "m": manager_id,
                    "r": ref,
                    "n": name,
                },
                "geometry": {
                    "type": "LineString",
                    "coordinates": coords,
                },
            })

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False), encoding="utf-8")
    kb = round(out_path.stat().st_size / 1024)
    print(f"[BDOT][OK] {out_path}: odcinki={len(features)} ({counts}), rozmiar={kb} KB")


def main():
    zip_bytes = download_bdot_zip()

    with tempfile.TemporaryDirectory() as tmpdir:
        roads, admins = load_layers_from_zip(zip_bytes, tmpdir)

        # Upewniamy się, że obie warstwy są w układzie EPSG:2180 (PUWG 1992)
        if roads.crs is None:
            roads = roads.set_crs(epsg=2180)
        elif roads.crs.to_epsg() != 2180:
            roads = roads.to_crs(epsg=2180)

        if admins.crs is None:
            admins = admins.set_crs(epsg=2180)
        elif admins.crs.to_epsg() != 2180:
            admins = admins.to_crs(epsg=2180)

        print("[BDOT][INFO] Kolumny OT_SKJZ_L:", list(roads.columns))
        cat_col = pick_col(roads.columns, ["KAT_ZARZAD", "KAT_ZARZ", "kategoriaZarzadzania", "kategoriaZ"])
        ref_col = pick_col(roads.columns, ["NUMER_DROG", "NR_DROGI", "numer", "NUMER", "NR_DR"])
        name_col = pick_col(roads.columns, ["NAZWA_DROG", "ULI_NAZW_1", "NAZWA", "nazwa", "NAZWA_UL"])
        surf_col = pick_col(roads.columns, ["MATE_NAWIE", "materialNawierzchni"])

        if not cat_col:
            raise RuntimeError(f"Nie znaleziono kolumny kategorii zarządzania w OT_SKJZ_L: {list(roads.columns)}")

        print(f"[BDOT][INFO] Użyte kolumny: kat={cat_col}, nr={ref_col}, nazwa={name_col}, nawierzchnia={surf_col}")
        print("[BDOT][INFO] Wartości kategorii w OT_SKJZ_L:", roads[cat_col].value_counts(dropna=False).to_dict())

        # 1. Drogi krajowe i wojewódzkie dla całego Powiatu Kłodzkiego
        cat_series = roads[cat_col].astype(str).str.lower()
        dk_dw = roads[cat_series.str.contains("krajow|wojew", na=False)]
        export_geojson(dk_dw, OUT_DK_DW, cat_col, ref_col, name_col)

        # 2. Drogi powiatowe, gminne oraz wybrane wewnętrzne (z nazwą ulicy lub utwardzone) w granicach MNR (+5 m tolerancji)
        mnr_poly = find_mnr_polygon(admins)
        mnr_clip_area = mnr_poly.buffer(5.0)

        local_roads = roads[cat_series.str.contains("powiat|gmin|wewn", na=False)]
        local_roads = local_roads[local_roads.intersects(mnr_clip_area)].copy()
        local_roads = local_roads[
            local_roads.apply(lambda r: keep_internal_road(r, cat_col, name_col, surf_col), axis=1)
        ]
        local_roads["geometry"] = local_roads.geometry.intersection(mnr_clip_area)
        local_roads = local_roads[~local_roads.geometry.is_empty]

        export_geojson(local_roads, OUT_MNR, cat_col, ref_col, name_col)


if __name__ == "__main__":
    main()
