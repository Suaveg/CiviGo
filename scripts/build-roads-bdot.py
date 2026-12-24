import io
import json
import os
import re
import time
import zipfile
from pathlib import Path

import geopandas as gpd
import requests
from shapely.geometry import LineString, MultiLineString, Polygon, MultiPolygon, mapping
from shapely.ops import unary_union

OUT_DIR = Path("docs/data")
OUT_DIR.mkdir(parents=True, exist_ok=True)
OVERRIDES_PATH = Path("scripts/bdot-overrides.json")

PROXY_BASE = os.environ.get(
    "BDOT_PROXY_BASE", "https://bdot-proxy.suaveg12.workers.dev"
).rstrip("/")

URLS = [
    f"{PROXY_BASE}/bdot10k/schemat2021/SHP/02/0208_SHP.zip",
    f"{PROXY_BASE}/bdot10k/schemat2021/GPKG/02/0208_GPKG.zip",
]
if os.environ.get("BDOT_FALLBACK_URL"):
    URLS.append(os.environ["BDOT_FALLBACK_URL"])

PAVED_SURFACES = {
    "masa bitumiczna",
    "beton",
    "kostka kamienna",
    "kostka prefabrykowana",
    "płyty betonowe",
    "bruk",
    "klinkier",
    "kostka",
    "asfalt",
}


def download_zip() -> bytes:
    last_err = None
    headers = {"User-Agent": "LocalWatch-BDOT-Builder/2.0"}
    for url in URLS:
        for attempt in range(1, 4):
            try:
                print(f"[BDOT][INFO] Pobieram paczkę (próba {attempt}/3): {url}")
                resp = requests.get(url, headers=headers, timeout=180)
                resp.raise_for_status()
                mb = len(resp.content) / (1024 * 1024)
                print(f"[BDOT][OK] Pobrano {mb:.1f} MB")
                return resp.content
            except Exception as exc:
                last_err = exc
                print(f"[BDOT][WARN] Błąd pobierania {url} (próba {attempt}): {exc}")
                if attempt < 3:
                    print("[BDOT][INFO] Czekam 15 s przed kolejną próbą...")
                    time.sleep(15)
    raise RuntimeError(f"Nie udało się pobrać paczki BDOT10k: {last_err}")


def read_layer_from_zip(zf: zipfile.ZipFile, workdir: Path, layer_code: str) -> gpd.GeoDataFrame:
    names = zf.namelist()
    gpkg_files = [n for n in names if n.lower().endswith(".gpkg")]
    if gpkg_files:
        gpkg_name = gpkg_files[0]
        gpkg_path = workdir / Path(gpkg_name).name
        if not gpkg_path.exists():
            gpkg_path.write_bytes(zf.read(gpkg_name))
        return gpd.read_file(gpkg_path, layer=layer_code)

    shp_matches = [n for n in names if layer_code.lower() in n.lower() and n.lower().endswith(".shp")]
    if not shp_matches:
        raise RuntimeError(f"Nie znaleziono warstwy {layer_code} w archiwum ZIP.")

    shp_stem = shp_matches[0][:-4].lower()
    extracted_shp = None
    for n in names:
        if n.lower().startswith(shp_stem + "."):
            out_p = workdir / Path(n).name
            out_p.write_bytes(zf.read(n))
            if n.lower().endswith(".shp"):
                extracted_shp = out_p
    return gpd.read_file(extracted_shp)


def pick_col(cols, candidates):
    cols_map = {c.upper(): c for c in cols}
    for cand in candidates:
        if cand.upper() in cols_map:
            return cols_map[cand.upper()]
    return None


def round_coords(obj, precision=5):
    if isinstance(obj, (list, tuple)):
        if obj and isinstance(obj[0], (int, float)):
            return [round(float(x), precision) for x in obj]
        return [round_coords(x, precision) for x in obj]
    return obj


def clean_str(val) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    if s.lower() in {"nan", "none", "null", "brak"}:
        return ""
    return s


def load_overrides() -> dict:
    if not OVERRIDES_PATH.exists():
        return {"byId": {}}
    try:
        data = json.loads(OVERRIDES_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {"byId": {}}
    except Exception as exc:
        print(f"[BDOT][WARN] Nie udało się wczytać {OVERRIDES_PATH}: {exc}")
        return {"byId": {}}


def export_lines_geojson(gdf_2180: gpd.GeoDataFrame, out_path: Path, props_fn, simplify_m: float = 3.0):
    if gdf_2180.empty:
        out_path.write_text('{"type":"FeatureCollection","features":[]}', encoding="utf-8")
        print(f"[BDOT][WARN] {out_path}: brak odcinków")
        return

    gdf = gdf_2180.copy()
    if simplify_m > 0:
        gdf["geometry"] = gdf.geometry.simplify(simplify_m, preserve_topology=True)
    gdf_wgs = gdf.to_crs(epsg=4326)

    features = []
    counts = {}
    for _, row in gdf_wgs.iterrows():
        geom = row.geometry
        if geom is None or geom.is_empty:
            continue
        if isinstance(geom, (LineString, MultiLineString)):
            geoms = [geom]
        else:
            geoms = [g for g in getattr(geom, "geoms", []) if isinstance(g, (LineString, MultiLineString)) and not g.is_empty]
        if not geoms:
            continue

        props = props_fn(row)
        cat = props.get("c", "other")
        counts[cat] = counts.get(cat, 0) + 1

        for g in geoms:
            geom_json = mapping(g)
            geom_json["coordinates"] = round_coords(geom_json["coordinates"], 5)
            features.append({"type": "Feature", "properties": props, "geometry": geom_json})

    payload = json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False, separators=(",", ":"))
    out_path.write_text(payload, encoding="utf-8")
    kb = len(payload.encode("utf-8")) // 1024
    print(f"[BDOT][OK] {out_path}: odcinki={len(features)} ({counts}), rozmiar={kb} KB")


def find_unit_geom(adja: gpd.GeoDataFrame, terc_code: str, name_match: str, kind_hint: str, area_range: tuple):
    col_terc = pick_col(adja.columns, ["IDTERYTJED", "TERYT"])
    col_name = pick_col(adja.columns, ["NAZWA"])
    col_kind = pick_col(adja.columns, ["RODZAJ"])

    # 1. Dokładne dopasowanie po TERC (IDTERYTJED)
    if col_terc:
        m = adja[adja[col_terc].astype(str).str.strip() == terc_code]
        if not m.empty:
            geom = unary_union(m.geometry)
            print(f"[BDOT][OK] Znaleziono granicę {terc_code} ({name_match}) po IDTERYTJED (obszar={geom.area/1e6:.2f} km²)")
            return geom

    # 2. Dopasowanie po nazwie + rodzaju
    if col_name and col_kind:
        m = adja[
            adja[col_name].astype(str).str.lower().str.contains(name_match.lower(), na=False)
            & adja[col_kind].astype(str).str.lower().str.contains(kind_hint.lower(), na=False)
        ]
        if not m.empty:
            geom = unary_union(m.geometry)
            print(f"[BDOT][OK] Znaleziono granicę {name_match} po nazwie+rodzaju (obszar={geom.area/1e6:.2f} km²)")
            return geom

    # 3. Dopasowanie po nazwie + przybliżonej powierzchni (km²)
    if col_name:
        lo, hi = area_range
        cands = adja[adja[col_name].astype(str).str.lower().str.contains(name_match.lower(), na=False)]
        for _, row in cands.iterrows():
            area_km2 = row.geometry.area / 1e6
            if lo <= area_km2 <= hi:
                print(f"[BDOT][OK] Znaleziono granicę {name_match} po nazwie+obszarze (obszar={area_km2:.2f} km²)")
                return row.geometry

    raise RuntimeError(f"Nie znaleziono granicy dla {name_match} (TERC {terc_code}) w OT_ADJA_A.")


def export_boundaries(adja: gpd.GeoDataFrame, out_path: Path):
    col_terc = pick_col(adja.columns, ["IDTERYTJED"])
    col_name = pick_col(adja.columns, ["NAZWA"])
    col_kind = pick_col(adja.columns, ["RODZAJ"])

    print("[BDOT][INFO] Jednostki w OT_ADJA_A:")
    for _, r in adja.iterrows():
        terc = clean_str(r[col_terc]) if col_terc else ""
        kind = clean_str(r[col_kind]) if col_kind else ""
        name = clean_str(r[col_name]) if col_name else ""
        print(f"  - TERC={terc} | RODZAJ={kind} | NAZWA={name} | obszar={r.geometry.area/1e6:.2f} km²")

    # 14 gmin Powiatu Kłodzkiego: TERC 0208XX1 (miejska), 0208XX2 (wiejska), 0208XX3 (miejsko-wiejska)
    gminy_rows = []
    if col_terc:
        gminy_df = adja[adja[col_terc].astype(str).str.strip().str.match(r"^0208\d{2}[123]$", na=False)].copy()
    else:
        gminy_df = adja[adja[col_kind].astype(str).str.lower().str.contains("gmina", na=False)].copy()

    # Fallback: jeśli w BDOT10k dla gmin miejsko-wiejskich są osobne poligony (4=miasto, 5=obszar wiejski),
    # a brak zbiorczego rekordu 3, scal je po pierwszych 6 cyfrach TERC.
    if col_terc and len(gminy_df) < 14:
        sub_df = adja[adja[col_terc].astype(str).str.strip().str.match(r"^0208\d{2}[12345]$", na=False)].copy()
        sub_df["_prefix6"] = sub_df[col_terc].astype(str).str.strip().str[:6]
        existing_p6 = set(gminy_df[col_terc].astype(str).str.strip().str[:6])
        for p6, grp in sub_df.groupby("_prefix6"):
            if p6 in existing_p6:
                continue
            merged_geom = unary_union(grp.geometry)
            base_name = clean_str(grp.iloc[0][col_name])
            gminy_rows.append({"t": "gmina", "terc": p6 + "3", "n": base_name, "geometry": merged_geom})

    for _, r in gminy_df.iterrows():
        terc = clean_str(r[col_terc]) if col_terc else ""
        name = clean_str(r[col_name]) if col_name else ""
        kind = clean_str(r[col_kind]).lower() if col_kind else ""
        # Rozróżnienie w etykiecie dla Nowej Rudy i Kłodzka (miasto vs gmina wiejska)
        if name in {"Nowa Ruda", "Kłodzko"}:
            if terc.endswith("1") or "miejska" in kind:
                label = f"{name} (miasto)"
            elif terc.endswith("2") or "wiejska" in kind:
                label = f"{name} (gmina)"
            else:
                label = name
        else:
            label = name
        gminy_rows.append({"t": "gmina", "terc": terc, "n": label, "geometry": r.geometry})

    # Granica Powiatu Kłodzkiego (z OT_ADJA_A lub suma 14 gmin)
    powiat_geom = None
    if col_terc:
        p_df = adja[adja[col_terc].astype(str).str.strip() == "0208"]
        if not p_df.empty:
            powiat_geom = unary_union(p_df.geometry)
    if powiat_geom is None and col_kind:
        p_df = adja[adja[col_kind].astype(str).str.lower() == "powiat"]
        if not p_df.empty:
            powiat_geom = unary_union(p_df.geometry)
    if powiat_geom is None and gminy_rows:
        powiat_geom = unary_union([g["geometry"] for g in gminy_rows])

    all_rows = list(gminy_rows)
    if powiat_geom is not None:
        all_rows.append({"t": "powiat", "terc": "0208", "n": "Powiat Kłodzki", "geometry": powiat_geom})

    b_gdf = gpd.GeoDataFrame(all_rows, crs=adja.crs)
    b_gdf["geometry"] = b_gdf.geometry.simplify(15.0, preserve_topology=True)
    b_wgs = b_gdf.to_crs(epsg=4326)

    features = []
    for _, row in b_wgs.iterrows():
        geom = row.geometry
        if geom is None or geom.is_empty:
            continue
        if not isinstance(geom, (Polygon, MultiPolygon)):
            polys = [g for g in getattr(geom, "geoms", []) if isinstance(g, (Polygon, MultiPolygon))]
            if not polys:
                continue
            geom = unary_union(polys)
        geom_json = mapping(geom)
        geom_json["coordinates"] = round_coords(geom_json["coordinates"], 5)
        features.append({
            "type": "Feature",
            "properties": {"t": row["t"], "terc": row["terc"], "n": row["n"]},
            "geometry": geom_json,
        })

    payload = json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False, separators=(",", ":"))
    out_path.write_text(payload, encoding="utf-8")
    kb = len(payload.encode("utf-8")) // 1024
    print(f"[BDOT][OK] {out_path}: gminy={len(gminy_rows)}, powiat={1 if powiat_geom is not None else 0}, rozmiar={kb} KB")


def build_local_roads(
    skjz: gpd.GeoDataFrame,
    unit_geom,
    out_path: Path,
    municipal_mgr: str,
    col_kat: str,
    col_nr: str,
    col_nazwa: str,
    col_naw: str,
    col_id: str,
    overrides_by_id: dict,
):
    unit_gdf = gpd.GeoDataFrame([{"geometry": unit_geom}], crs=skjz.crs)
    clipped = gpd.clip(skjz, unit_gdf)

    kat_s = clipped[col_kat].astype(str).str.strip().str.lower()
    keep_pub = kat_s.isin(["gminna", "powiatowa"])

    nazwa_s = clipped[col_nazwa].apply(clean_str) if col_nazwa else ""
    naw_s = clipped[col_naw].astype(str).str.strip().str.lower() if col_naw else ""
    keep_int = (kat_s == "wewnętrzna") & ((nazwa_s != "") | (naw_s.isin(PAVED_SURFACES)))

    local = clipped[keep_pub | keep_int].copy()

    def make_props(row):
        lid = clean_str(row[col_id]) if col_id else ""
        k = clean_str(row[col_kat]).lower()
        if k == "powiatowa":
            cat, mgr = "county", "zdp"
        elif k == "gminna":
            cat, mgr = "municipal", municipal_mgr
        else:
            cat, mgr = "internal", ""

        props = {"c": cat}
        if mgr:
            props["m"] = mgr
        nr = clean_str(row[col_nr]) if col_nr else ""
        if nr:
            props["r"] = nr
        nazwa = clean_str(row[col_nazwa]) if col_nazwa else ""
        if nazwa:
            props["n"] = nazwa
        if lid:
            props["id"] = lid
            if lid in overrides_by_id:
                props.update(overrides_by_id[lid])
        return props

    export_lines_geojson(local, out_path, make_props, simplify_m=2.0)


def main():
    raw_zip = download_zip()
    overrides = load_overrides().get("byId", {})
    if overrides:
        print(f"[BDOT][INFO] Wczytano {len(overrides)} nadpisań LOKALNYID z {OVERRIDES_PATH}")

    workdir = Path("/tmp/bdot_work")
    workdir.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
        skjz = read_layer_from_zip(zf, workdir, "OT_SKJZ_L")
        adja = read_layer_from_zip(zf, workdir, "OT_ADJA_A")

    if skjz.crs is None:
        skjz = skjz.set_crs(epsg=2180)
    if adja.crs is None:
        adja = adja.set_crs(epsg=2180)
    if adja.crs != skjz.crs:
        adja = adja.to_crs(skjz.crs)

    print(f"[BDOT][INFO] Kolumny OT_SKJZ_L: {list(skjz.columns)}")
    col_kat = pick_col(skjz.columns, ["KAT_ZARZAD", "kategoriaZarzadzania"])
    col_nr = pick_col(skjz.columns, ["NUMER_DROG", "numer"])
    col_nazwa = pick_col(skjz.columns, ["NAZWA_DROG", "nazwa"])
    col_naw = pick_col(skjz.columns, ["MATE_NAWIE", "materialNawierzchni"])
    col_id = pick_col(skjz.columns, ["LOKALNYID"])
    print(f"[BDOT][INFO] Użyte kolumny: kat={col_kat}, nr={col_nr}, nazwa={col_nazwa}, nawierzchnia={col_naw}, id={col_id}")

    kat_counts = skjz[col_kat].astype(str).str.strip().str.lower().value_counts().to_dict()
    print(f"[BDOT][INFO] Wartości kategorii w OT_SKJZ_L: {kat_counts}")

    # 1. DK + DW całego powiatu
    dk_dw = skjz[skjz[col_kat].astype(str).str.strip().str.lower().isin(["krajowa", "wojewódzka"])].copy()

    def dk_dw_props(row):
        k = clean_str(row[col_kat]).lower()
        cat, mgr = ("national", "gddkia") if k == "krajowa" else ("regional", "dsdik")
        props = {"c": cat, "m": mgr}
        nr = clean_str(row[col_nr]) if col_nr else ""
        if nr:
            props["r"] = nr
        nazwa = clean_str(row[col_nazwa]) if col_nazwa else ""
        if nazwa:
            props["n"] = nazwa
        return props

    export_lines_geojson(dk_dw, OUT_DIR / "roads-dk-dw.geojson", dk_dw_props, simplify_m=4.0)

    # 2. Granice 14 gmin i Powiatu Kłodzkiego
    export_boundaries(adja, OUT_DIR / "boundaries-klodzko.geojson")

    # 3. Miasto Nowa Ruda (TERC 0208041, ~37 km²)
    mnr_geom = find_unit_geom(adja, "0208041", "Nowa Ruda", "miejska", (30.0, 45.0))
    build_local_roads(
        skjz, mnr_geom, OUT_DIR / "roads-mnr.geojson", "mnr",
        col_kat, col_nr, col_nazwa, col_naw, col_id, overrides,
    )

    # 4. Gmina Wiejska Nowa Ruda (TERC 0208112, ~140 km²)
    gnr_geom = find_unit_geom(adja, "0208112", "Nowa Ruda", "wiejska", (120.0, 160.0))
    build_local_roads(
        skjz, gnr_geom, OUT_DIR / "roads-gnr.geojson", "gnr",
        col_kat, col_nr, col_nazwa, col_naw, col_id, overrides,
    )


if __name__ == "__main__":
    main()
