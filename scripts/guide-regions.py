"""Build or sync src/data/guide-regions.json.

Usage:
  1. Official eBird API v2 (recommended; requires EBIRD_API_KEY env var):
     EBIRD_API_KEY=... python3 scripts/guide-regions.py --ebird
     EBIRD_API_KEY=... python3 scripts/guide-regions.py --ebird --countries KR,JP
  2. Legacy BirdRecognitionKit resources:
     python3 scripts/guide-regions.py <BirdRecognitionKit Engine/Resources folder>
"""

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from unicodedata import normalize

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "src" / "data"
OUT = DATA / "guide-regions.json"
EBIRD_API = "https://api.ebird.org/v2"


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_regions(output: dict[str, str]):
    sorted_output = dict(sorted(output.items()))
    OUT.write_text(json.dumps(sorted_output, separators=(",", ":")) + "\n", encoding="utf-8")


def name_key(value: str) -> str:
    return " ".join(normalize("NFC", value).replace("’", "'").casefold().split())


def ebird_get_json(path: str, token: str, retries: int = 3):
    url = f"{EBIRD_API}{path}"
    last_err = None
    for attempt in range(retries + 1):
        req = urllib.request.Request(
            url,
            headers={
                "X-eBirdApiToken": token,
                "Accept": "application/json",
                "User-Agent": "LiferAtlas-Sync/1.0",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            if err.code == 404:
                return []
            last_err = err
            if err.code in (429, 500, 502, 503, 504) and attempt < retries:
                time.sleep(2 ** attempt)
                continue
            raise
        except Exception as err:
            last_err = err
            if attempt < retries:
                time.sleep(2 ** attempt)
                continue
            raise
    if last_err:
        raise last_err
    return []


def sync_from_ebird(countries_arg: str | None, workers: int):
    token = os.environ.get("EBIRD_API_KEY", "").strip()
    if not token:
        print(
            "Error: EBIRD_API_KEY environment variable is required for --ebird mode.",
            file=sys.stderr,
        )
        sys.exit(1)

    valid_codes = set(read_json(DATA / "species-index.json").keys())
    existing: dict[str, str] = read_json(OUT) if OUT.exists() else {}

    if countries_arg:
        countries = sorted({
            c.strip().upper()
            for c in countries_arg.split(",")
            if re.fullmatch(r"[A-Za-z]{2}", c.strip())
        })
        if not countries:
            print("Error: --countries must contain valid 2-letter ISO codes (e.g. KR,JP).", file=sys.stderr)
            sys.exit(1)
        output = dict(existing)
    else:
        raw_regions = ebird_get_json("/ref/region/list/country/world", token)
        countries = sorted({
            str(item.get("code", "")).strip().upper()
            for item in raw_regions
            if re.fullmatch(r"[A-Z]{2}", str(item.get("code", "")).strip().upper())
        })
        output = {}

    total = len(countries)
    print(f"Syncing {total} countries from eBird API v2 (workers={workers})...")

    failed: list[str] = []

    def fetch_country(cc: str):
        time.sleep(0.08)
        codes = ebird_get_json(f"/product/spplist/{cc}", token)
        filtered = sorted({
            str(code).strip().lower()
            for code in codes
            if str(code).strip().lower() in valid_codes
        })
        return cc, filtered

    done = 0
    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        futures = {pool.submit(fetch_country, cc): cc for cc in countries}
        for future in as_completed(futures):
            cc = futures[future]
            done += 1
            try:
                _, filtered = future.result()
                if filtered:
                    output[cc] = " ".join(filtered)
                elif cc in output:
                    del output[cc]
            except Exception as err:
                failed.append(cc)
                print(f"  WARN: {cc} failed ({err}); keeping previous entry if available", file=sys.stderr)
                if cc in existing:
                    output[cc] = existing[cc]
            if done % 25 == 0 or done == total:
                print(f"  Progress: {done}/{total}")

    write_regions(output)
    kr_count = len(output.get("KR", "").split()) if "KR" in output else 0
    print(f"Done: {len(output)} regions written to {OUT} (KR={kr_count} species)")
    if failed:
        print(f"Failed regions ({len(failed)}): {', '.join(sorted(failed))}", file=sys.stderr)


def build_from_resources(resources: Path):
    index = read_json(DATA / "species-index.json")
    checklist = read_json(resources / "countries.json")
    scientific = read_json(resources / "scientific.json")
    english = read_json(resources / "species.json")["names"]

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
    write_regions(output)
    print(f"{len(output)} regions, {len(mapped)}/{len(source_ids)} checklist taxa mapped")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("resources", nargs="?", type=Path, help="Legacy BirdRecognitionKit Engine/Resources folder")
    parser.add_argument("--ebird", action="store_true", help="Sync country checklists from official eBird API v2")
    parser.add_argument("--countries", type=str, default=None, help="Optional comma-separated country codes (e.g. KR,JP)")
    parser.add_argument("--workers", type=int, default=4, help="Concurrent requests for --ebird mode (default: 4)")
    args = parser.parse_args()

    if args.ebird:
        sync_from_ebird(args.countries, args.workers)
    elif args.resources is not None:
        build_from_resources(args.resources)
    else:
        parser.error("Provide --ebird or a BirdRecognitionKit Engine/Resources directory.")


if __name__ == "__main__":
    main()
