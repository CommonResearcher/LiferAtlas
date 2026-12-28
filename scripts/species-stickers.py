"""Build compact app/species-stickers.json from huashu-bird-sticker data/stickers.json.

Usage:
  curl -sSL "https://raw.githubusercontent.com/alchaincyf/huashu-bird-sticker/main/data/stickers.json" -o stickers.json
  python3 scripts/species-stickers.py stickers.json [ebird-taxonomy.csv]
  python3 scripts/species-stickers.py --patch-splits
"""
import csv
import json
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
species_index = json.loads((root / "src" / "data" / "species-index.json").read_text(encoding="utf-8"))
out = root / "src" / "data" / "species-stickers.json"

# Explicit closest parent overrides for recent eBird splits whose parent has a different 6-letter stem.
SPLIT_PARENT = {
    "stonec7": "sibsto1",  # Amur Stonechat <- Siberian Stonechat
    "hoocro1": "carcro1",  # Hooded Crow <- Carrion Crow
    "andduc1": "rudduc",   # Andean Duck <- Ruddy Duck
    "saaswi1": "fotswi",   # Salim Ali's Swift <- Pacific Swift
    "blyswi1": "fotswi",   # Blyth's Swift <- Pacific Swift
    "cooswi1": "fotswi",   # Cook's Swift <- Pacific Swift
    "rubrat1": "boorat1",  # Rufous-booted Racket-tail <- White-booted Racket-tail
    "venpet1": "whnpet",   # Vanuatu Petrel <- White-necked Petrel
    "balshe1": "levshe1",  # Balearic Shearwater <- Yelkouan Shearwater
    "moorew1": "tahrew1",  # Moorea Reed Warbler <- Tahiti Reed Warbler
    "anjwhe1": "madwhe1",  # Anjouan White-eye <- Malagasy White-eye
    "mohwhe1": "madwhe1",  # Moheli White-eye <- Malagasy White-eye
    "aldwhe1": "madwhe1",  # Aldabra White-eye <- Malagasy White-eye
    "wcweye1": "silver3",  # White-chested White-eye <- Silvereye
    "inagna1": "guigna3",  # Inambari Gnatcatcher <- Guianan Gnatcatcher
    "malsta1": "chtsta2",  # Malabar Starling <- Chestnut-tailed Starling
}


def apply_split_fallbacks(by_code: dict) -> int:
    added = 0
    for child, parent in SPLIT_PARENT.items():
        if child in species_index and child not in by_code and parent in by_code:
            by_code[child] = by_code[parent]
            added += 1

    stem_genus: dict[tuple[str, str], list[str]] = {}
    for code, aliases in species_index.items():
        if code in by_code and len(aliases) > 1 and aliases[1]:
            stem = re.sub(r"\d+$", "", code)
            genus = aliases[1].split()[0].lower()
            if len(stem) == 6:
                stem_genus.setdefault((stem, genus), []).append(code)

    for code, aliases in species_index.items():
        if code in by_code or len(aliases) < 2 or not aliases[1]:
            continue
        stem = re.sub(r"\d+$", "", code)
        genus = aliases[1].split()[0].lower()
        sibs = stem_genus.get((stem, genus))
        if len(stem) == 6 and sibs:
            by_code[code] = by_code[sorted(sibs)[0]]
            added += 1
    return added


if len(sys.argv) == 2 and sys.argv[1] == "--patch-splits":
    payload = json.loads(out.read_text(encoding="utf-8"))
    added = apply_split_fallbacks(payload["byCode"])
    out.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"patched={added} byCode={len(payload['byCode'])} size={out.stat().st_size}")
    sys.exit(0)

stickers_path = Path(sys.argv[1])
taxonomy_csv = Path(sys.argv[2]) if len(sys.argv) > 2 else None

raw = json.loads(stickers_path.read_text(encoding="utf-8"))
stickers = raw["stickers"]

dirs = []
dir_id = {}
by_sci = {}
by_en = {}

for item in stickers:
    file_path = item.get("file", "")
    if not file_path.startswith("stickers/") or not file_path.endswith(".webp"):
        continue
    rel = file_path[len("stickers/") : -len(".webp")]
    parts = rel.rsplit("/", 1)
    if len(parts) != 2:
        continue
    folder, slug = parts
    if folder not in dir_id:
        dir_id[folder] = len(dirs)
        dirs.append(folder)
    entry = [dir_id[folder], slug]
    sci = item.get("scientificName", "").strip().lower()
    en = item.get("en", "").strip().lower()
    if sci:
        by_sci[sci] = entry
    if en:
        by_en[en] = entry

by_code = {}

if taxonomy_csv and taxonomy_csv.exists():
    with taxonomy_csv.open(encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            code = r["SPECIES_CODE"].strip().lower()
            sci = r["SCIENTIFIC_NAME"].strip().lower()
            com = r["COMMON_NAME"].strip().lower()
            hit = by_sci.get(sci) or by_en.get(com)
            if code and hit:
                by_code[code] = hit

for code, aliases in species_index.items():
    if code in by_code:
        continue
    en = aliases[0].strip().lower() if len(aliases) > 0 else ""
    sci = aliases[1].strip().lower() if len(aliases) > 1 else ""
    hit = by_sci.get(sci) or by_en.get(en)
    if hit:
        by_code[code] = hit

added = apply_split_fallbacks(by_code)

payload = {
    "cdn": "https://cdn.jsdelivr.net/gh/alchaincyf/huashu-bird-sticker@main/stickers/",
    "raw": "https://raw.githubusercontent.com/alchaincyf/huashu-bird-sticker@main/stickers/",
    "dirs": dirs,
    "byCode": by_code,
}
out.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"dirs={len(dirs)} byCode={len(by_code)} split_fallbacks={added} size={out.stat().st_size}")
