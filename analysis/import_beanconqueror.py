"""Copy matched Beanconqueror readings into Decaid shot records.

Usage:
  python3 -I analysis/import_beanconqueror.py HOST:PORT DATA_DIR [--apply | --check] [--only ID] [--limit N]
  python3 -I analysis/import_beanconqueror.py HOST:PORT DATA_DIR --restore [--apply]

Reads DATA_DIR/matched.csv (from match.py). Without --apply it prints what it
would write. Before each write it appends the shot's current values to
DATA_DIR/bc_import_backup.jsonl; --restore writes those values back. --check
is a dry run that reads each shot first, so it reports what --apply would do.

Brews that already carry an import are skipped. Brews recorded through the
skin (they have annotations.extras.filter3) only get the fields that are still
empty, so values entered in the skin are never replaced.
"""

import csv
import json
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

DELAY_S = 0.25
PAGE = 100
CONTEXT_KEYS = ("coffeeName", "coffeeRoaster", "grinderModel", "grinderSetting", "targetDoseWeight")
ANNOTATION_KEYS = ("actualDoseWeight", "actualYield", "drinkTds", "drinkEy")
VALID_TDS = (0.5, 3.0)
VALID_EY = (15.0, 30.0)


def truthy(value):
    return value in ("1", "True", "true")


def number(value):
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    return v if v > 0 else None


def request(host, method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(f"http://{host}{path}", data=data, method=method)
    req.add_header("content-type", "application/json")
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read()
    return json.loads(raw) if raw else None


def clean_matches(data_dir):
    with open(data_dir / "matched.csv", newline="") as f:
        for row in csv.DictReader(f):
            if not truthy(row["matched"]):
                continue
            if truthy(row["match_outer"]) or truthy(row["match_yield_mismatch"]):
                continue
            yield row


def payload(row, imported_at):
    dose = number(row["bc_dose"])
    cup = number(row["bc_beverage"])
    tds = number(row["bc_tds"])
    if tds is not None and not (VALID_TDS[0] <= tds <= VALID_TDS[1]):
        tds = None
    ey = number(row["bc_ey"])
    if ey is None and tds and cup and dose:
        ey = round(tds * cup / dose, 2)
    if tds is None or ey is None or not (VALID_EY[0] <= ey <= VALID_EY[1]):
        ey = None

    annotations = {}
    if dose:
        annotations["actualDoseWeight"] = dose
    if cup:
        annotations["actualYield"] = cup
    if tds:
        annotations["drinkTds"] = tds
    if ey:
        annotations["drinkEy"] = ey
    annotations["extras"] = {
        "beanconqueror": {
            "brewId": row["bc_bc_uuid"],
            "importedAt": imported_at,
            "grind": row["bc_grind_raw"] or None,
            "roastDate": row["bc_roast_date"] or None,
        }
    }

    context = {}
    if row["bc_bean_name"]:
        context["coffeeName"] = row["bc_bean_name"]
    if row["bc_roaster"]:
        context["coffeeRoaster"] = row["bc_roaster"]
    if row["bc_mill"]:
        context["grinderModel"] = row["bc_mill"]
    if row["bc_grind"]:
        context["grinderSetting"] = row["bc_grind"]
    if dose:
        context["targetDoseWeight"] = dose
    return {"annotations": annotations, "workflow": {"context": context}}


def snapshot(shot):
    annotations = shot.get("annotations") or {}
    context = (shot.get("workflow") or {}).get("context") or {}
    extras = annotations.get("extras") or {}
    return {
        "id": shot["id"],
        "annotations": {k: annotations.get(k) for k in ANNOTATION_KEYS},
        "beanconqueror": extras.get("beanconqueror"),
        "context": {k: context.get(k) for k in CONTEXT_KEYS},
        "recorded_by_skin": bool(extras.get("filter3")),
    }


def is_empty(value):
    return value is None or value == "" or value == 0


def fill_missing(body, current):
    """Keep only the fields the shot does not have yet."""
    annotations = {
        k: v for k, v in body["annotations"].items() if k == "extras" or is_empty(current["annotations"].get(k))
    }
    context = {k: v for k, v in body["workflow"]["context"].items() if is_empty(current["context"].get(k))}
    return {"annotations": annotations, "workflow": {"context": context}}


def plan_write(body, current):
    """Return the body to send for this shot, or None to leave it alone."""
    if current["beanconqueror"]:
        return None
    return fill_missing(body, current) if current["recorded_by_skin"] else body


def list_snapshots(host):
    snapshots, offset = {}, 0
    while True:
        page = request(host, "GET", f"/api/v1/shots?profileTitle=Filter3&limit={PAGE}&offset={offset}")
        for shot in page["items"]:
            snapshots[shot["id"]] = snapshot(shot)
        offset += PAGE
        if offset >= page["total"]:
            return snapshots


def load_backups(path):
    backups = {}
    if path.exists():
        for line in path.read_text().splitlines():
            if line.strip():
                entry = json.loads(line)
                backups.setdefault(entry["id"], entry)
    return backups


def run_import(host, data_dir, apply, only, limit, check_existing=False):
    backup_path = data_dir / "bc_import_backup.jsonl"
    backups = load_backups(backup_path)
    imported_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    rows = [r for r in clean_matches(data_dir) if not only or r["id"] == only]
    if limit:
        rows = rows[:limit]
    counts = {"written": 0, "skipped": 0, "with_tds": 0, "missing": 0}
    snapshots = list_snapshots(host) if apply or check_existing else {}
    for i, row in enumerate(rows, 1):
        body = payload(row, imported_at)
        has_tds = "drinkTds" in body["annotations"]
        if not apply and not check_existing:
            if i <= 3:
                print(json.dumps({"id": row["id"], **body}, indent=1))
            counts["written"] += 1
            counts["with_tds"] += has_tds
            continue
        current = snapshots.get(row["id"])
        if current is None:
            counts["missing"] += 1
            continue
        body = plan_write(body, current)
        if body is None:
            counts["skipped"] += 1
            continue
        if not apply:
            counts["written"] += 1
            counts["with_tds"] += "drinkTds" in body["annotations"]
            continue
        if row["id"] not in backups:
            with backup_path.open("a") as f:
                f.write(json.dumps(current) + "\n")
            backups[row["id"]] = current
        request(host, "PUT", f"/api/v1/shots/{row['id']}", body)
        counts["written"] += 1
        counts["with_tds"] += "drinkTds" in body["annotations"]
        if i % 50 == 0:
            print(f"{i}/{len(rows)}", flush=True)
        time.sleep(DELAY_S)
    print(("Wrote" if apply else "Would write"), counts)


def run_restore(host, data_dir, apply):
    backups = load_backups(data_dir / "bc_import_backup.jsonl")
    for i, entry in enumerate(backups.values(), 1):
        body = {
            "annotations": {**entry["annotations"], "extras": {"beanconqueror": entry["beanconqueror"]}},
            "workflow": {"context": entry["context"]},
        }
        if not apply:
            if i <= 2:
                print(json.dumps(body, indent=1))
            continue
        request(host, "PUT", f"/api/v1/shots/{entry['id']}", body)
        time.sleep(DELAY_S)
    print(("Restored" if apply else "Would restore"), len(backups))


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 2
    host, data_dir = argv[1], Path(argv[2])
    flags = argv[3:]
    apply = "--apply" in flags
    only = flags[flags.index("--only") + 1] if "--only" in flags else None
    limit = int(flags[flags.index("--limit") + 1]) if "--limit" in flags else None
    if "--restore" in flags:
        run_restore(host, data_dir, apply)
    else:
        run_import(host, data_dir, apply, only, limit, check_existing="--check" in flags)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
