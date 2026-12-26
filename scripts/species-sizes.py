"""Build compact src/data/species-sizes.json from AVONET (Tobias et al. 2022, CC BY 4.0).

Computes an approximate visual body-size scale (cm) per eBird species code using
AVONET body mass and linear anatomical measurements (beak, wing, tail, tarsus),
falling back to genus median and eBird family median for recent taxonomic splits.

Usage:
  curl -sSL "https://ndownloader.figshare.com/files/38429873" -o /tmp/ELEData.zip
  python3 scripts/species-sizes.py /tmp/ELEData.zip
"""
import csv
import io
import json
import math
import statistics
import sys
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
species_index = json.loads((root / "src" / "data" / "species-index.json").read_text(encoding="utf-8"))
taxonomy = json.loads((root / "src" / "data" / "species-taxonomy.json").read_text(encoding="utf-8"))
families = taxonomy["families"]
order_map = taxonomy["order"]

src_path = Path(sys.argv[1])


def fnum(v: str | None) -> float:
    try:
        x = float(v or "")
        return x if math.isfinite(x) and x > 0 else 0.0
    except ValueError:
        return 0.0


def estimate_size_cm(row: dict[str, str]) -> float:
    mass = fnum(row.get("Mass"))
    wing = fnum(row.get("Wing.Length"))
    tail = fnum(row.get("Tail.Length"))
    tarsus = fnum(row.get("Tarsus.Length"))
    beak = fnum(row.get("Beak.Length_Culmen"))
    if mass <= 0:
        return 0.0
    # 3D body scale from cube-root of mass blended with linear anatomical span (cm)
    # so slender long-legged/long-tailed birds and stout heavy birds both scale naturally.
    mass_cm = 5.0 * (mass ** (1.0 / 3.0))
    lin_cm = (beak + wing * 0.62 + tail * 0.65 + tarsus * 0.85) / 10.0
    cm = 0.65 * mass_cm + 0.35 * lin_cm if lin_cm > 0 else mass_cm
    return round(cm, 1) if cm < 20 else round(cm)


def read_avonet_rows(path: Path):
    if path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as z:
            with z.open("ELEData/TraitData/AVONET1_BirdLife.csv") as f:
                yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig"))
    else:
        with path.open(encoding="utf-8-sig", newline="") as f:
            yield from csv.DictReader(f)


by_sci: dict[str, float] = {}
by_genus: dict[str, list[float]] = {}
by_fam: dict[str, list[float]] = {}

for row in read_avonet_rows(src_path):
    sci = (row.get("Species1") or "").strip().lower()
    cm = estimate_size_cm(row)
    if not sci or cm <= 0:
        continue
    by_sci[sci] = cm
    genus = sci.split()[0]
    by_genus.setdefault(genus, []).append(cm)
    fam = (row.get("Family1") or "").strip().lower()
    if fam:
        by_fam.setdefault(fam, []).append(cm)

genus_med = {g: (round(statistics.median(v), 1) if statistics.median(v) < 20 else round(statistics.median(v))) for g, v in by_genus.items()}
fam_med = {f: (round(statistics.median(v), 1) if statistics.median(v) < 20 else round(statistics.median(v))) for f, v in by_fam.items()}

sizes: dict[str, float] = {}
ebird_fam_vals: dict[int, list[float]] = {}
direct = genus_fb = fam_fb = ebird_fam_fb = 0

for code, aliases in species_index.items():
    sci = aliases[1].strip().lower() if len(aliases) > 1 else ""
    hit = by_sci.get(sci)
    if hit is None:
        for extra in aliases[2:]:
            if " " in extra and extra.lower() in by_sci:
                hit = by_sci[extra.lower()]
                break
    if hit is not None:
        sizes[code] = hit
        direct += 1
    else:
        genus = sci.split()[0] if sci else ""
        if genus in genus_med:
            sizes[code] = genus_med[genus]
            genus_fb += 1
        else:
            tax = order_map.get(code)
            fam_sci = families[tax[1]][2].lower() if tax else ""
            if fam_sci in fam_med:
                sizes[code] = fam_med[fam_sci]
                fam_fb += 1

    if code in sizes:
        tax = order_map.get(code)
        if tax:
            ebird_fam_vals.setdefault(tax[1], []).append(sizes[code])

ebird_fam_med = {
    fid: (round(statistics.median(v), 1) if statistics.median(v) < 20 else round(statistics.median(v)))
    for fid, v in ebird_fam_vals.items()
}

for code in species_index:
    if code in sizes:
        continue
    tax = order_map.get(code)
    if tax and tax[1] in ebird_fam_med:
        sizes[code] = ebird_fam_med[tax[1]]
        ebird_fam_fb += 1

out = root / "src" / "data" / "species-sizes.json"
out.write_text(json.dumps(sizes, separators=(",", ":")), encoding="utf-8")
print(
    f"total={len(species_index)} covered={len(sizes)} "
    f"direct={direct} genus={genus_fb} avonet_fam={fam_fb} ebird_fam={ebird_fam_fb} "
    f"size={out.stat().st_size}"
)
