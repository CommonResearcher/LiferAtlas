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
    ("Beak.Length_Culmen", "Beak Culmen"),
]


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
            habitat = row["Habitat"]
            values = [*measurements, habitat if habitat not in ("", "NA") else None]
            if any(value is not None for value in values):
                by_name[row["Species1"].strip().casefold()] = values

traits = {}
for code, aliases in index.items():
    if len(aliases) < 2:
        continue
    values = by_name.get(aliases[1].strip().casefold())
    if values is not None:
        traits[code] = values

output = root / "src/data/species-traits.json"
output.write_text(json.dumps(traits, separators=(",", ":")) + "\n", encoding="utf-8")
print(f"Wrote traits for {len(traits)} entries.")
