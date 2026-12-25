"""Build or sync app/species-index.json.

Usage:
  1. From BirdRecognitionKit resources:
     python3 scripts/species-index.py ../BirdRecognitionKit/Sources/BirdRecognitionKit/Engine/Resources
  2. Sync with official eBird public taxonomy CSVs (preserving non-colliding IOC/legacy aliases):
     curl -sSL "https://api.ebird.org/v2/ref/taxonomy/ebird?fmt=csv&cat=species&locale=en" -o /tmp/ebird-en.csv
     curl -sSL "https://api.ebird.org/v2/ref/taxonomy/ebird?fmt=csv&cat=species&locale=ko" -o /tmp/ebird-ko.csv
     python3 scripts/species-index.py --ebird /tmp/ebird-en.csv /tmp/ebird-ko.csv
"""
import csv
import json
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

out = Path(__file__).resolve().parents[1] / "src" / "data" / "species-index.json"


def has_hangul(s: str) -> bool:
    return any("\uac00" <= ch <= "\ud7a3" for ch in s)


def loose_key(s: str) -> str:
    s = unicodedata.normalize("NFD", s)
    s = "".join(ch for ch in s if not (0x0300 <= ord(ch) <= 0x036F))
    s = unicodedata.normalize("NFC", s).strip().lower()
    s = re.sub(r"[’‘`´]", "'", s)
    s = re.sub(r"[-‐‑‒–—]+", " ", s)
    s = re.sub(r"\bgrey", "gray", s)
    s = re.sub(r"\bcolour", "color", s)
    s = re.sub(r"\bsulphur", "sulfur", s)
    return re.sub(r"\s+", " ", s)


def compact_key(s: str) -> str:
    return re.sub(r"[\s']+", "", loose_key(s))


if len(sys.argv) == 4 and sys.argv[1] == "--ebird":
    en_path, ko_path = Path(sys.argv[2]), Path(sys.argv[3])
    existing = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {}
    with en_path.open(encoding="utf-8-sig", newline="") as f:
        en = {r["SPECIES_CODE"].strip().lower(): r for r in csv.DictReader(f) if r["SPECIES_CODE"].strip()}
    with ko_path.open(encoding="utf-8-sig", newline="") as f:
        ko = {r["SPECIES_CODE"].strip().lower(): r for r in csv.DictReader(f) if r["SPECIES_CODE"].strip()}

    primary_owners = {}
    for code, er in en.items():
        kr = ko.get(code, {})
        for s in (er["COMMON_NAME"].strip(), er["SCIENTIFIC_NAME"].strip(), kr.get("COMMON_NAME", "").strip()):
            if s:
                primary_owners[" ".join(s.lower().split())] = code

    old_by_sci = {}
    for code, arr in existing.items():
        if code not in en and len(arr) > 1:
            old_by_sci[arr[1].strip().lower()] = arr

    index = {}
    for code in sorted(en):
        er = en[code]
        kr = ko.get(code, {})
        eb_en = er["COMMON_NAME"].strip()
        eb_sci = er["SCIENTIFIC_NAME"].strip()
        eb_ko_raw = kr.get("COMMON_NAME", "").strip()
        eb_ko = eb_ko_raw if has_hangul(eb_ko_raw) else ""

        old = existing.get(code) or old_by_sci.get(eb_sci.lower()) or []
        old_en = old[0].strip() if len(old) > 0 else ""
        old_sci = old[1].strip() if len(old) > 1 else ""
        old_rest = [x.strip() for x in old[2:] if x and x.strip()]
        old_kos = [x for x in old_rest if has_hangul(x)]
        old_other = [x for x in old_rest if not has_hangul(x)]

        primary_ko = eb_ko or (old_kos[0] if old_kos else "")
        seen_compact = {compact_key(eb_en), compact_key(eb_sci)}
        if primary_ko:
            seen_compact.add(compact_key(primary_ko))

        extras = []
        for cand in [old_en, old_sci, *old_kos, *old_other]:
            if not cand:
                continue
            ck = compact_key(cand)
            if ck in seen_compact:
                continue
            ek = " ".join(cand.lower().split())
            if ek in primary_owners and primary_owners[ek] != code:
                continue
            seen_compact.add(ck)
            extras.append(cand)

        if extras:
            index[code] = [eb_en, eb_sci, primary_ko, *extras]
        elif primary_ko:
            index[code] = [eb_en, eb_sci, primary_ko]
        else:
            index[code] = [eb_en, eb_sci]
else:
    root = Path(sys.argv[1])
    data = json.loads((root / "species.json").read_text())
    scientific = json.loads((root / "scientific.json").read_text())
    korean = defaultdict(set)
    with (root / "birds.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            if row["Korean"].strip():
                korean[row["English"].strip()].add(row["Korean"].strip())

    index = {}
    for key, code in data["ebird"].items():
        assert re.fullmatch("[a-z0-9]+", code) and code not in index
        name = data["names"][key]
        index[code] = [name, scientific.get(key, ""), *sorted(korean[name])]

out.write_text(
    "{\n" + ",\n".join(json.dumps(k) + ":" + json.dumps(index[k], ensure_ascii=False) for k in sorted(index)) + "\n}\n",
    encoding="utf-8",
)
print(len(index), sum(len(v) > 2 and bool(v[2]) for v in index.values()), out.stat().st_size)
