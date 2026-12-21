"""Prepara los datos geográficos de Perú para Pulso Crítico.

* ``geo``: descarga HDX COD-AB Perú (INEI/IGN) y genera
  ``data/peru_ubigeos_simplified.geojson`` (DEP/PROV/DIST, MultiPolygon).
* ``pois``: consulta OpenStreetMap (Overpass) y genera
  ``data/peru_critical_pois.json``.

Uso (desde backend/)::

    .venv/bin/python -m app.scripts.prepare_peru_geo [--only geo|pois]
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import zipfile
from pathlib import Path
from typing import Any

import httpx
from shapely.geometry import MultiPolygon, Polygon, mapping, shape
from shapely.geometry.base import BaseGeometry
from shapely.ops import unary_union
from shapely.validation import make_valid

ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
GEO_OUT = DATA_DIR / "peru_ubigeos_simplified.geojson"
POIS_OUT = DATA_DIR / "peru_critical_pois.json"

HDX_PACKAGE = "https://data.humdata.org/api/3/action/package_show?id=cod-ab-per"
HDX_RESOURCE = "per_admin_boundaries.geojson.zip"
OVERPASS_URLS = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
)
USER_AGENT = "pulso-critico-prototype/0.1 (kirothon demo; data prep script)"

TOLERANCE = {"DEP": 0.001, "PROV": 0.0005, "DIST": 0.0002}
LEVELS = {1: "DEP", 2: "PROV", 3: "DIST"}
EXPECTED = {"DEP": 25, "PROV": 196, "DIST": 1873}
CONTROL = ("140101", "140105", "140106")
MAX_POIS = 3000


# --------------------------------------------------------------------------- #
# Límites administrativos
# --------------------------------------------------------------------------- #
def download_boundaries() -> list[Path]:
    """Descarga y extrae per_admin{1,2,3}.geojson en data/raw/."""
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    targets = [RAW_DIR / f"per_admin{i}.geojson" for i in (1, 2, 3)]
    if all(t.exists() for t in targets):
        print("[geo] GeoJSON crudos ya presentes en data/raw/, se reutilizan.")
        return targets
    zip_path = RAW_DIR / HDX_RESOURCE
    with httpx.Client(timeout=120, follow_redirects=True, headers={"User-Agent": USER_AGENT}) as client:
        pkg = client.get(HDX_PACKAGE).raise_for_status().json()
        url = next(r["url"] for r in pkg["result"]["resources"] if r["name"] == HDX_RESOURCE)
        print(f"[geo] Descargando {url}")
        with client.stream("GET", url) as resp:
            resp.raise_for_status()
            with zip_path.open("wb") as fh:
                for chunk in resp.iter_bytes(1 << 20):
                    fh.write(chunk)
    with zipfile.ZipFile(zip_path) as zf:
        for t in targets:
            zf.extract(t.name, RAW_DIR)
    return targets


def to_multipolygon(geom: BaseGeometry) -> MultiPolygon:
    """Normaliza cualquier geometría a MultiPolygon válido."""
    if not geom.is_valid:
        geom = make_valid(geom)
    polys: list[Polygon] = []

    def collect(g: BaseGeometry) -> None:
        if isinstance(g, Polygon):
            if not g.is_empty:
                polys.append(g)
        elif hasattr(g, "geoms"):
            for sub in g.geoms:
                collect(sub)

    collect(geom)
    return MultiPolygon(polys)


def ubigeo(srcid: str | None) -> str:
    return (srcid or "").removeprefix("PE")


def build_features(level_no: int, path: Path) -> list[dict[str, Any]]:
    level = LEVELS[level_no]
    fc = json.loads(path.read_text(encoding="utf-8"))
    sample = fc["features"][0]["properties"]
    for key in (f"adm{level_no}_srcid", f"adm{level_no}_name"):
        if key not in sample:
            raise KeyError(f"Campo {key} no encontrado en {path.name}: {sorted(sample)}")

    groups: dict[str, list[BaseGeometry]] = {}
    meta: dict[str, dict[str, Any]] = {}
    for feat in fc["features"]:
        props = feat["properties"]
        code = ubigeo(props[f"adm{level_no}_srcid"])
        groups.setdefault(code, []).append(shape(feat["geometry"]))
        meta.setdefault(code, props)

    out: list[dict[str, Any]] = []
    for code, geoms in sorted(groups.items()):
        p = meta[code]
        merged = unary_union([g if g.is_valid else make_valid(g) for g in geoms])
        simple = merged.simplify(TOLERANCE[level], preserve_topology=True)
        multi = to_multipolygon(simple)
        parent = "" if level_no == 1 else ubigeo(p.get(f"adm{level_no - 1}_srcid"))
        out.append(
            {
                "type": "Feature",
                "properties": {
                    "code": code,
                    "level": level,
                    "name": p[f"adm{level_no}_name"],
                    "parent_code": parent or None,
                    "dep_name": p.get("adm1_name"),
                    "prov_name": p.get("adm2_name") if level_no >= 2 else None,
                },
                "geometry": mapping(multi),
            }
        )
    print(f"[geo] {level}: {len(out)} unidades")
    return out


def vertex_count(geom: dict[str, Any]) -> int:
    return sum(len(ring) for poly in geom["coordinates"] for ring in poly)


def run_geo() -> None:
    paths = download_boundaries()
    features: list[dict[str, Any]] = []
    for level_no, path in zip((1, 2, 3), paths, strict=True):
        features.extend(build_features(level_no, path))

    GEO_OUT.parent.mkdir(parents=True, exist_ok=True)
    GEO_OUT.write_text(
        json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    # Validación
    counts = {lv: sum(1 for f in features if f["properties"]["level"] == lv) for lv in EXPECTED}
    invalid = [f["properties"]["code"] for f in features if not shape(f["geometry"]).is_valid]
    non_multi = [f["properties"]["code"] for f in features if f["geometry"]["type"] != "MultiPolygon"]
    by_code = {f["properties"]["code"]: f for f in features if f["properties"]["level"] == "DIST"}
    print(f"[geo] Conteos: {counts} (esperado {EXPECTED})")
    print(f"[geo] Geometrías inválidas: {len(invalid)} {invalid[:5]}; no MultiPolygon: {len(non_multi)}")
    for code in CONTROL:
        f = by_code.get(code)
        n = vertex_count(f["geometry"]) if f else 0
        print(f"[geo] Control {code} ({f['properties']['name'] if f else '?'}): {n} vértices")
        if n <= 6:
            print(f"[geo] ADVERTENCIA: {code} tiene <= 6 vértices", file=sys.stderr)
    size_mb = GEO_OUT.stat().st_size / 1e6
    print(f"[geo] {GEO_OUT} -> {size_mb:.1f} MB")
    if size_mb > 40:
        print(
            "[geo] El archivo supera 40 MB. Opciones: subir tolerancia DIST (p. ej. 0.0004), "
            "redondear coordenadas a 5 decimales, o servir solo con gzip (Nginx)."
        )


# --------------------------------------------------------------------------- #
# POIs críticos (OpenStreetMap / Overpass)
# --------------------------------------------------------------------------- #
# (ISO 3166-2 del área, etiqueta)
REGIONS = (("PE-LAM", "Lambayeque"), ("PE-PIU", "Piura"), ("PE-LAL", "La Libertad"), ("PE-LIM", "Lima"), ("PE-CAL", "Callao"))
# bbox (sur, oeste, norte, este) de ciudades principales para colegios y capitales
CITIES: dict[str, tuple[float, float, float, float]] = {
    "Chiclayo": (-6.82, -79.90, -6.72, -79.80),
    "Piura": (-5.25, -80.70, -5.14, -80.58),
    "Trujillo": (-8.17, -79.10, -8.05, -78.98),
    "Lima": (-12.20, -77.15, -11.95, -76.90),
    "Callao": (-12.10, -77.18, -12.00, -77.07),
}
CATEGORY_WEIGHT = {
    "HOSPITAL": 25,
    "PUENTE": 20,
    "AGUA_SANEAMIENTO": 18,
    "ENERGIA": 15,
    "COLEGIO": 10,
}
# Máximo por categoría para quedar <= MAX_POIS (los de mayor impacto primero).
CATEGORY_CAP = {"HOSPITAL": 900, "PUENTE": 600, "AGUA_SANEAMIENTO": 400, "ENERGIA": 500, "COLEGIO": 600}

FILTERS: dict[str, list[str]] = {
    "HOSPITAL": ['nwr["amenity"="hospital"]["name"]'],
    "PUENTE": ['way["bridge"="yes"]["name"]["highway"]', 'nwr["man_made"="bridge"]["name"]'],
    "AGUA_SANEAMIENTO": ['nwr["man_made"~"^(water_works|water_tower|reservoir_covered)$"]'],
    "ENERGIA": ['nwr["power"="substation"]'],
}


def overpass(client: httpx.Client, query: str, attempts: int = 4) -> list[dict[str, Any]]:
    delay = 10.0
    for attempt in range(1, attempts + 1):
        for url in OVERPASS_URLS:
            try:
                resp = client.post(url, data={"data": query})
                if resp.status_code == 200:
                    return list(resp.json().get("elements", []))
                print(f"[pois] {url} -> HTTP {resp.status_code} (intento {attempt})")
            except (httpx.HTTPError, ValueError) as exc:
                print(f"[pois] {url} -> {exc!r} (intento {attempt})")
        time.sleep(delay)
        delay *= 2
    raise RuntimeError("Overpass no respondió tras varios reintentos")


def element_point(el: dict[str, Any]) -> tuple[float, float] | None:
    if "lat" in el and "lon" in el:
        return float(el["lat"]), float(el["lon"])
    c = el.get("center")
    return (float(c["lat"]), float(c["lon"])) if c else None


def fetch_pois() -> list[dict[str, Any]]:
    pois: list[dict[str, Any]] = []
    with httpx.Client(timeout=httpx.Timeout(200, connect=20), headers={"User-Agent": USER_AGENT}) as client:

        def collect(category: str, query: str, default_name: str, region: str) -> None:
            cache = RAW_DIR / f"overpass_{region}_{category}.json".replace(" ", "_")
            if cache.exists():
                els = json.loads(cache.read_text(encoding="utf-8"))
            else:
                try:
                    els = overpass(client, query, attempts=3)
                except RuntimeError:
                    print(f"[pois] OMITIDO {region} {category} (Overpass no respondió)", file=sys.stderr)
                    return
                RAW_DIR.mkdir(parents=True, exist_ok=True)
                cache.write_text(json.dumps(els), encoding="utf-8")
                time.sleep(3)  # cortesía con el servidor
            n = 0
            for el in els:
                pt = element_point(el)
                if pt is None:
                    continue
                tags = el.get("tags", {})
                name = (tags.get("name") or default_name).strip()
                pois.append(
                    {
                        "name": name,
                        "category": category,
                        "impact_weight": CATEGORY_WEIGHT[category],
                        "lat": round(pt[0], 6),
                        "lng": round(pt[1], 6),
                        "_named": bool(tags.get("name")),
                        "_region": region,
                    }
                )
                n += 1
            print(f"[pois] {region:12s} {category:17s} {n}")

        default_names = {
            "HOSPITAL": "Establecimiento de salud",
            "PUENTE": "Puente",
            "AGUA_SANEAMIENTO": "Planta de agua",
            "ENERGIA": "Subestación eléctrica",
        }
        for iso, label in REGIONS:
            for category, filts in FILTERS.items():
                body = "".join(f"{f}(area.a);" for f in filts)
                query = f'[out:json][timeout:150];area["ISO3166-2"="{iso}"]->.a;({body});out center tags;'
                collect(category, query, default_names[category], label)
        for city, (s, w, n, e) in CITIES.items():
            query = f'[out:json][timeout:150];(nwr["amenity"="school"]["name"]({s},{w},{n},{e}););out center tags;'
            collect("COLEGIO", query, "Colegio", city)
    return pois


def dedupe_and_limit(pois: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[tuple[str, str, int, int]] = set()
    unique: list[dict[str, Any]] = []
    for p in pois:
        key = (p["category"], p["name"].lower(), round(p["lat"] * 500), round(p["lng"] * 500))  # ~220 m
        if key in seen:
            continue
        seen.add(key)
        unique.append(p)
    result: list[dict[str, Any]] = []
    for category, cap in CATEGORY_CAP.items():
        items = [p for p in unique if p["category"] == category]
        items.sort(key=lambda p: (not p["_named"], p["name"]))  # con nombre primero
        result.extend(items[:cap])
    result = result[:MAX_POIS]
    return [{k: v for k, v in p.items() if not k.startswith("_")} for p in result]


def fallback_pois() -> list[dict[str, Any]]:
    """Conjunto mínimo MANUAL (aproximado) para Chiclayo/Lambayeque si Overpass falla."""
    rows = [
        ("Hospital Regional Lambayeque", "HOSPITAL", -6.7716, -79.8396),
        ("Hospital Nacional Almanzor Aguinaga Asenjo", "HOSPITAL", -6.7826, -79.8350),
        ("Hospital Las Mercedes", "HOSPITAL", -6.7679, -79.8420),
        ("Hospital Provincial Docente Belén de Lambayeque", "HOSPITAL", -6.7060, -79.9060),
        ("Puente Reque", "PUENTE", -6.8700, -79.8300),
        ("Puente Eten", "PUENTE", -6.9100, -79.8700),
        ("Puente Lambayeque", "PUENTE", -6.7000, -79.9050),
        ("Planta de Tratamiento de Agua EPSEL Chiclayo", "AGUA_SANEAMIENTO", -6.7700, -79.8250),
        ("Subestación Chiclayo Oeste", "ENERGIA", -6.7800, -79.8600),
        ("Colegio Santa Maria Reina", "COLEGIO", -6.7710, -79.8400),
        ("I.E. San José", "COLEGIO", -6.7730, -79.8370),
        ("I.E. Pedro Ruiz Gallo", "COLEGIO", -6.7690, -79.8450),
    ]
    w = CATEGORY_WEIGHT
    return [
        {"name": n, "category": c, "impact_weight": w[c], "lat": lat, "lng": lng}
        for n, c, lat, lng in rows
    ]


def run_pois() -> None:
    try:
        raw = fetch_pois()
        if not raw:
            raise RuntimeError("sin resultados")
        pois = dedupe_and_limit(raw)
        source = "OpenStreetMap/Overpass"
    except RuntimeError as exc:
        print(f"[pois] FALLO Overpass: {exc}. Usando conjunto MÍNIMO MANUAL (no es dato real de OSM).", file=sys.stderr)
        pois = fallback_pois()
        source = "manual-fallback"
    POIS_OUT.parent.mkdir(parents=True, exist_ok=True)
    POIS_OUT.write_text(json.dumps(pois, ensure_ascii=False, indent=0), encoding="utf-8")
    by_cat: dict[str, int] = {}
    for p in pois:
        by_cat[p["category"]] = by_cat.get(p["category"], 0) + 1
    print(f"[pois] Fuente: {source}. Total {len(pois)} {by_cat}")
    print(f"[pois] {POIS_OUT} -> {POIS_OUT.stat().st_size / 1e3:.0f} KB")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", choices=("geo", "pois"), default=None)
    args = parser.parse_args()
    if args.only in (None, "geo"):
        run_geo()
    if args.only in (None, "pois"):
        run_pois()


if __name__ == "__main__":
    main()
