"""Bring a Beanconqueror export into Decaid in one step.

Usage:
  python3 -I analysis/sync_beanconqueror.py HOST:PORT EXPORT [--apply] [--data DATA_DIR]

EXPORT is an unzipped export folder, an export .zip (manual or automatic), or a
folder holding automatic export zips, in which case the newest one is used.

Steps:
  1. Unpack the export into DATA_DIR/bc_export.
  2. Download Filter3 brews that are new since the last run (GET only).
  3. Match Decaid brews to Beanconqueror brews (bc_load, shot_features, match).
  4. Import the matched readings (see import_beanconqueror.py).
  5. Write the open bags (not finished, not in the freezer, newest added
     first) to the skin's store key "coffees", so the coffee picker offers them,
     with the names of archived coffees, which the picker leaves out, and the
     frozen beans it offers for a single brew.

Without --apply, nothing is written to Decaid: steps 4 and 5 report what they
would do.
"""

import json
import re
import shutil
import subprocess
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from bc_load import parse_date  # noqa: E402
from import_beanconqueror import request, run_import  # noqa: E402

EXPORT_FILE = re.compile(r"^Beanconqueror(_Brews_\d+)?\.json$")
AUTOMATIC_ZIP = re.compile(r"^Beanconqueror.*\.zip$")
MAX_MEMBER_BYTES = 200 * 1024 * 1024
MAX_BAGS = 12
STORE_KEY = "coffees"


def newest_zip(folder):
    zips = [p for p in folder.iterdir() if p.is_file() and AUTOMATIC_ZIP.match(p.name)]
    return max(zips, key=lambda p: p.stat().st_mtime) if zips else None


def unpack(export, target):
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)
    if export.is_dir() and (export / "Beanconqueror.json").exists():
        for path in export.iterdir():
            if EXPORT_FILE.match(path.name):
                shutil.copyfile(path, target / path.name)
        return f"folder {export.name}"
    source = export if export.is_file() else newest_zip(export)
    if source is None:
        raise SystemExit(f"No Beanconqueror export found in {export}")
    with zipfile.ZipFile(source) as archive:
        for member in archive.infolist():
            name = Path(member.filename).name
            if member.is_dir() or not EXPORT_FILE.match(name):
                continue
            if member.file_size > MAX_MEMBER_BYTES:
                raise SystemExit(f"{name} in {source.name} is unexpectedly large")
            with archive.open(member) as src, open(target / name, "wb") as dst:
                shutil.copyfileobj(src, dst)
    if not (target / "Beanconqueror.json").exists():
        raise SystemExit(f"{source.name} has no Beanconqueror.json")
    return f"zip {source.name}"


def run_step(script, *args):
    sys.stdout.flush()
    subprocess.run([sys.executable, "-I", str(HERE / script), *map(str, args)], check=True)


def clean_name(name):
    return re.sub(r"\s+", " ", (name or "").strip())


def is_open(bean):
    return not bean.get("finished") and not (bean.get("frozenDate") and not bean.get("unfrozenDate"))


def archived_coffees(export_dir):
    beans = json.loads((export_dir / "Beanconqueror.json").read_text()).get("BEANS") or []
    open_names = {clean_name(b.get("name")).lower() for b in beans if is_open(b)}
    seen, result = set(), []
    for bean in beans:
        name = clean_name(bean.get("name"))
        key = name.lower()
        if not name or is_open(bean) or key in open_names or key in seen:
            continue
        seen.add(key)
        result.append(name)
    return result


def frozen_bags(export_dir):
    beans = json.loads((export_dir / "Beanconqueror.json").read_text()).get("BEANS") or []
    bags = []
    for bean in beans:
        name = clean_name(bean.get("name"))
        if not name or bean.get("finished") or not bean.get("frozenDate") or bean.get("unfrozenDate"):
            continue
        roast_ts = parse_date(bean.get("roastingDate"))
        frozen_ts = parse_date(bean.get("frozenDate"))
        bags.append(
            {
                "name": name,
                "roaster": clean_name(bean.get("roaster")) or None,
                "roastDate": datetime.fromtimestamp(roast_ts, timezone.utc).date().isoformat() if roast_ts else None,
                "frozenDate": datetime.fromtimestamp(frozen_ts, timezone.utc).date().isoformat() if frozen_ts else None,
            }
        )
    bags.sort(key=lambda b: b["name"])
    bags.sort(key=lambda b: b["frozenDate"] or "", reverse=True)
    seen, result = set(), []
    for bag in bags:
        if bag["name"].lower() in seen:
            continue
        seen.add(bag["name"].lower())
        result.append(bag)
    return result


def open_bags(export_dir):
    doc = json.loads((export_dir / "Beanconqueror.json").read_text())
    bags = []
    for bean in doc.get("BEANS") or []:
        name = clean_name(bean.get("name"))
        if not name or not is_open(bean):
            continue
        config = bean.get("config") or {}
        roast_ts = parse_date(bean.get("roastingDate"))
        bags.append(
            {
                "name": name,
                "roaster": clean_name(bean.get("roaster")) or None,
                "roastDate": datetime.fromtimestamp(roast_ts, timezone.utc).date().isoformat() if roast_ts else None,
                "_order": config.get("unix_timestamp") or 0,
            }
        )
    bags.sort(key=lambda b: b["_order"], reverse=True)
    seen, result = set(), []
    for bag in bags:
        key = bag["name"].lower()
        if key in seen:
            continue
        seen.add(key)
        result.append({k: v for k, v in bag.items() if not k.startswith("_")})
        if len(result) == MAX_BAGS:
            break
    return result


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 2
    host, export = argv[1], Path(argv[2]).expanduser()
    flags = argv[3:]
    apply = "--apply" in flags
    data_dir = Path(flags[flags.index("--data") + 1]) if "--data" in flags else HERE / "data"
    export_dir = data_dir / "bc_export"

    print("1. Unpacking", unpack(export, export_dir))
    print("2. Downloading new brews from Decaid")
    run_step("extract_shots.py", host, data_dir)
    print("3. Matching")
    run_step("bc_load.py", export_dir, data_dir / "bc_brews.csv")
    run_step("shot_features.py", data_dir / "raw", data_dir / "shot_features.csv")
    run_step("match.py", data_dir / "shot_features.csv", data_dir / "bc_brews.csv", data_dir)
    print("4. Importing" if apply else "4. Checking what would be imported")
    run_import(host, data_dir, apply, None, None, check_existing=not apply)

    bags = open_bags(export_dir)
    print(f"5. {len(bags)} open bags:", ", ".join(b["name"] for b in bags) or "none")
    if apply:
        body = {
            "updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "coffees": bags,
            "archived": archived_coffees(export_dir),
            "frozen": frozen_bags(export_dir),
        }
        request(host, "POST", f"/api/v1/store/filter3-skin/{STORE_KEY}", body)
        print("   Written to the skin's coffee list.")
    else:
        print("Dry run: nothing was written. Add --apply to write.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
