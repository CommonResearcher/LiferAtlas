"""Build species traits from the AVONET BirdLife CSV in the CC BY 4.0 archive.

Usage: python3 scripts/species-traits.py /path/to/ELEData.zip
"""

import csv
import io
import json
import math
import sys
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
index = json.loads((root / "src/data/species-index.json").read_text(encoding="utf-8"))
columns = [
    ("Mass", "Body Mass"),
    ("Wing.Length", "Wing Length"),
]


# Verified one-to-one name changes. Keep the current scientific name as the
# key so a future change to the index cannot inherit an outdated match by code.
verified_aliases = {
    "Cyanocorax caeruleus": "Cyanocorax coeruleus",
    "Euplectes anomalus": "Brachycope anomala",
    "Euthlypis lachrymosa": "Basileuterus lachrymosus",
    "Fringillaria affinis": "Emberiza affinis",
    "Fringillaria cabanisi": "Emberiza cabanisi",
    "Fringillaria capensis": "Emberiza capensis",
    "Fringillaria flaviventris": "Emberiza flaviventris",
    "Fringillaria goslingi": "Emberiza goslingi",
    "Fringillaria impetuani": "Emberiza impetuani",
    "Fringillaria poliopleura": "Emberiza poliopleura",
    "Fringillaria sahari": "Emberiza sahari",
    "Fringillaria socotrana": "Emberiza socotrana",
    "Fringillaria striolata": "Emberiza striolata",
    "Fringillaria tahapisi": "Emberiza tahapisi",
    "Icterus bullockii": "Icterus bullockiorum",
    "Melophus bruniceps": "Emberiza bruniceps",
    "Melophus lathami": "Emberiza lathami",
    "Melophus melanocephalus": "Emberiza melanocephala",
    "Muscicapa flavirostris": "Humblotia flavirostris",
    "Nannus hiemalis": "Troglodytes hiemalis",
    "Nannus pacificus": "Troglodytes pacificus",
    "Nannus troglodytes": "Troglodytes troglodytes",
    "Oressochen jubatus": "Neochen jubata",
    "Oressochen melanopterus": "Chloephaga melanoptera",
    "Pinarostola cinerea": "Pycnopygius cinereus",
    "Pinarostola ixoides": "Pycnopygius ixoides",
    "Poospizopsis hypochondria": "Poospizopsis hypocondria",
    "Protopelma chrysolophum": "Neopelma chrysolophum",
    "Schoeniclus aureolus": "Emberiza aureola",
    "Schoeniclus chrysophrys": "Emberiza chrysophrys",
    "Schoeniclus elegans": "Emberiza elegans",
    "Schoeniclus pallasi": "Emberiza pallasi",
    "Schoeniclus personatus": "Emberiza personata",
    "Schoeniclus pusillus": "Emberiza pusilla",
    "Schoeniclus rusticus": "Emberiza rustica",
    "Schoeniclus rutilus": "Emberiza rutila",
    "Schoeniclus schoeniclus": "Emberiza schoeniclus",
    "Schoeniclus siemsseni": "Emberiza siemsseni",
    "Schoeniclus spodocephalus": "Emberiza spodocephala",
    "Schoeniclus sulphuratus": "Emberiza sulphurata",
    "Schoeniclus tristrami": "Emberiza tristrami",
    "Schoeniclus variabilis": "Emberiza variabilis",
    "Schoeniclus yessoensis": "Emberiza yessoensis",
    "Sylviorthorhynchus desmursii": "Sylviorthorhynchus desmurii",
    "Troglodytes browni": "Thryorchilus browni",
}

def measured_value(value, inferred):
    if inferred or value in ("", "NA"):
        return None
    number = float(value)
    return number if math.isfinite(number) and number > 0 else None


by_name = {}
with zipfile.ZipFile(sys.argv[1]) as archive:
    with archive.open("ELEData/TraitData/AVONET1_BirdLife.csv") as source:
        for row in csv.DictReader(io.TextIOWrapper(source, encoding="utf-8-sig")):
            inferred = {value.strip() for value in row["Traits.inferred"].split(";")}
            measurements = [measured_value(row[column], trait in inferred) for column, trait in columns]
            ecology = [row[column] for column in ("Trophic.Niche", "Primary.Lifestyle", "Habitat", "Migration")]
            values = [*measurements, *(value if value not in ("", "NA") else None for value in ecology)]
            if any(value is not None for value in values):
                by_name[row["Species1"].strip().casefold()] = values

traits = {}
for code, aliases in index.items():
    if len(aliases) < 2:
        continue
    current_name = aliases[1].strip()
    values = by_name.get(current_name.casefold())
    if values is None and current_name in verified_aliases:
        values = by_name.get(verified_aliases[current_name].casefold())
    if values is not None:
        traits[code] = values

output = root / "src/data/species-traits.json"
output.write_text(json.dumps(traits, separators=(",", ":")) + "\n", encoding="utf-8")
print(f"Wrote traits for {len(traits)} entries.")
