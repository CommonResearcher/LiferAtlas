"""Build species IUCN Red List categories from the official GBIF DwC-A mirror.

Source:
  https://hosted-datasets.gbif.org/datasets/iucn/iucn-latest.zip
  (The IUCN Red List of Threatened Species, CC BY 4.0)

Usage:
  python3 scripts/species-iucn.py
  python3 scripts/species-iucn.py /path/to/iucn-latest.zip
"""

import ast
import io
import json
import re
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

IUCN_ZIP_URL = "https://hosted-datasets.gbif.org/datasets/iucn/iucn-latest.zip"

STATUS_CODES = {
    "Least Concern": "LC",
    "Near Threatened": "NT",
    "Vulnerable": "VU",
    "Endangered": "EN",
    "Critically Endangered": "CR",
    "Extinct in the Wild": "EW",
    "Extinct": "EX",
    "Data Deficient": "DD",
}

root = Path(__file__).resolve().parents[1]
index = json.loads((root / "src/data/species-index.json").read_text(encoding="utf-8"))
taxonomy = json.loads((root / "src/data/species-taxonomy.json").read_text(encoding="utf-8"))
regions = json.loads((root / "src/data/guide-regions.json").read_text(encoding="utf-8"))


def load_verified_aliases():
    source = (root / "scripts/species-traits.py").read_text(encoding="utf-8")
    tree = ast.parse(source)
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "verified_aliases"
            for target in node.targets
        ):
            return ast.literal_eval(node.value)
    return {}


def norm_en(value):
    s = value.strip().lower().replace("-", " ").replace("\u2019", "'")
    s = re.sub(r"\bgrey\b", "gray", s)
    s = re.sub(r"\bcolour\b", "color", s)
    s = re.sub(r"\bsulphur\b", "sulfur", s)
    return re.sub(r"\s+", " ", s)


def epithet_stem(name):
    parts = name.strip().split()
    return parts[1][:4].lower() if len(parts) >= 2 else ""


def extract_iucn_tables(zip_path):
    aves_ids = {}
    by_name = {}
    syns = {}
    status_by_id = {}
    en_by_name = {}

    with zipfile.ZipFile(zip_path) as archive:
        with archive.open("taxon.txt") as raw:
            for line in io.TextIOWrapper(raw, encoding="utf-8"):
                cols = line.rstrip("\n").split("\t")
                if len(cols) > 13 and cols[4] == "AVES" and cols[12] == "accepted":
                    binomial = f"{cols[7]} {cols[8]}".strip()
                    if binomial:
                        aves_ids[cols[0]] = binomial
                        by_name[binomial.casefold()] = cols[0]

        with archive.open("taxon.txt") as raw:
            for line in io.TextIOWrapper(raw, encoding="utf-8"):
                cols = line.rstrip("\n").split("\t")
                if len(cols) > 13 and cols[12] == "synonym" and cols[13] in aves_ids:
                    parts = cols[1].split()
                    if len(parts) >= 2:
                        binomial = f"{parts[0]} {parts[1]}".casefold()
                        syns.setdefault(binomial, cols[13])

        with archive.open("distribution.txt") as raw:
            for line in io.TextIOWrapper(raw, encoding="utf-8"):
                cols = line.rstrip("\n").split("\t")
                if cols[0] in aves_ids and len(cols) > 5:
                    code = STATUS_CODES.get(cols[5].strip())
                    if code:
                        status_by_id[cols[0]] = code

        with archive.open("vernacularname.txt") as raw:
            for line in io.TextIOWrapper(raw, encoding="utf-8"):
                cols = line.rstrip("\n").split("\t")
                if (
                    cols[0] in aves_ids
                    and len(cols) > 2
                    and cols[1].lower() in ("en", "eng", "english")
                ):
                    en_by_name.setdefault(norm_en(cols[2]), set()).add(cols[0])

    return aves_ids, by_name, syns, status_by_id, en_by_name


def match_species(entry, verified_aliases, aves_ids, by_name, syns, status_by_id, en_by_name):
    if not entry or len(entry) < 2:
        return None
    sci = entry[1].strip()
    candidates = [sci]
    if sci in verified_aliases:
        candidates.append(verified_aliases[sci])
    for alias in entry[3:]:
        if re.match(r"^[A-Z][a-z]+ [a-z]+", alias):
            parts = alias.split()
            binomial = f"{parts[0]} {parts[1]}"
            candidates.append(binomial)
            if binomial in verified_aliases:
                candidates.append(verified_aliases[binomial])

    for cand in candidates:
        key = cand.casefold()
        tid = by_name.get(key) or syns.get(key)
        if tid and tid in status_by_id:
            return status_by_id[tid]

    primary_en = norm_en(entry[0])
    tids = en_by_name.get(primary_en)
    if tids and len(tids) == 1:
        tid = next(iter(tids))
        sci_stem = epithet_stem(sci)
        iucn_stem = epithet_stem(aves_ids.get(tid, ""))
        if sci_stem and iucn_stem and sci_stem == iucn_stem and tid in status_by_id:
            return status_by_id[tid]

    return None


def main():
    verified_aliases = load_verified_aliases()
    temp_file = None
    try:
        if len(sys.argv) > 1:
            zip_path = Path(sys.argv[1])
        else:
            temp_file = tempfile.NamedTemporaryFile(suffix=".zip", delete=False)
            temp_file.close()
            zip_path = Path(temp_file.name)
            print(f"Downloading {IUCN_ZIP_URL} ...")
            urllib.request.urlretrieve(IUCN_ZIP_URL, zip_path)

        tables = extract_iucn_tables(zip_path)
    finally:
        if temp_file is not None:
            Path(temp_file.name).unlink(missing_ok=True)

    result = {}
    for code in sorted(index.keys()):
        status = match_species(index[code], verified_aliases, *tables)
        if status:
            result[code] = status

    output = root / "src/data/species-iucn.json"
    output.write_text(
        json.dumps(result, sort_keys=True, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )

    world_codes = list(taxonomy.get("order", {}).keys())
    world_matched = sum(1 for c in world_codes if c in result)
    kr_codes = regions.get("KR", "").split()
    kr_matched = sum(1 for c in kr_codes if c in result)
    print(f"Wrote IUCN categories for {len(result)} index entries.")
    print(f"World coverage: {world_matched}/{len(world_codes)} ({world_matched / len(world_codes) * 100:.1f}%)")
    if kr_codes:
        print(f"KR coverage: {kr_matched}/{len(kr_codes)} ({kr_matched / len(kr_codes) * 100:.1f}%)")


if __name__ == "__main__":
    main()
