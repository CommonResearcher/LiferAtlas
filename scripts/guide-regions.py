"""Map the BirdRecognitionKit regional checklists to this app's species codes."""

import argparse
import json
from collections import defaultdict
from pathlib import Path
from unicodedata import normalize

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "src" / "data"


def read_json(path):
    return json.loads(path.read_text())


def name_key(value):
    return " ".join(normalize("NFC", value).replace("’", "'").casefold().split())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("resources", type=Path, help="BirdRecognitionKit Engine/Resources folder")
    args = parser.parse_args()
    index = read_json(DATA / "species-index.json")
    checklist = read_json(args.resources / "countries.json")
    scientific = read_json(args.resources / "scientific.json")
    english = read_json(args.resources / "species.json")["names"]

    aliases = defaultdict(set)
    for code, names in index.items():
        for name in [*names[:2], *names[3:]]:
            if name:
                aliases[name_key(name)].add(code)

    mapped = {}
    source_ids = {item for group in checklist.values() for ids in group.values() for item in ids}
    for item in source_ids:
        for name in (scientific.get(item, ""), english.get(item, "")):
            codes = aliases.get(name_key(name), set())
            if len(codes) == 1:
                mapped[item] = next(iter(codes))
                break

    output = {}
    for region, group in sorted(checklist.items()):
        ids = {item for items in group.values() for item in items}
        output[region] = " ".join(sorted({mapped[item] for item in ids if item in mapped}))
    (DATA / "guide-regions.json").write_text(json.dumps(output, separators=(",", ":")) + "\n")
    print(f"{len(output)} regions, {len(mapped)}/{len(source_ids)} checklist taxa mapped")


if __name__ == "__main__":
    main()
