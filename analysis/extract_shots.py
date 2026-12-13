"""Download every Filter3 brew from a Decaid instance and summarise it.

Usage: python3 -I analysis/extract_shots.py <host:port> [out_dir]

Writes <out_dir>/raw/<id>.json.gz (the full shot record) and
<out_dir>/summary.csv (one row per brew). Read-only: only GET requests.
Already-downloaded brews are skipped, so the script can be re-run.
"""

import csv
import gzip
import hashlib
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

PAGE = 100
DELAY_S = 0.4


def get(base, path, timeout=60):
    with urllib.request.urlopen(f"{base}{path}", timeout=timeout) as response:
        return json.load(response)


def ts(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def num(value, default=0.0):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def profile_fingerprint(profile):
    steps = [
        (s.get("name"), num(s.get("seconds")), num(s.get("flow")), num(s.get("temperature")), num(s.get("volume")))
        for s in profile.get("steps", [])
    ]
    return hashlib.sha1(json.dumps(steps).encode()).hexdigest()[:10], steps


def summarise(shot):
    wf = shot.get("workflow") or {}
    profile = wf.get("profile") or {}
    ctx = wf.get("context") or {}
    ann = shot.get("annotations") or {}
    m = shot.get("measurements") or []
    fp, steps = profile_fingerprint(profile)
    row = {
        "id": shot["id"],
        "timestamp": shot["timestamp"],
        "source": "de1app" if shot["id"].startswith("de1app-") else "decaid",
        "profile_fp": fp,
        "profile_steps": json.dumps(steps),
        "time_end_s": sum(s[1] for s in steps),
        "target_yield": num(ctx.get("targetYield")) or num(profile.get("target_weight")),
        "dose": num(ann.get("actualDoseWeight")) or num(ctx.get("targetDoseWeight")),
        "actual_yield": num(ann.get("actualYield")),
        "tds": num(ann.get("drinkTds")),
        "ey": num(ann.get("drinkEy")),
        "enjoyment": num(ann.get("enjoyment")),
        "notes": (ann.get("espressoNotes") or "").replace("\n", " "),
        "coffee": ctx.get("coffeeName") or "",
        "roaster": ctx.get("coffeeRoaster") or "",
        "grinder": ctx.get("grinderModel") or "",
        "grind": ctx.get("grinderSetting") or "",
        "stop_reason": shot.get("stopReason") or "",
        "samples": len(m),
    }
    if not m:
        return row
    t0 = ts(m[0]["machine"]["timestamp"])
    rows = []
    for x in m:
        mm = x["machine"]
        sc = x.get("scale") or {}
        rows.append(
            (
                (ts(mm["timestamp"]) - t0).total_seconds(),
                sc.get("weight"),
                sc.get("weightFlow"),
                mm.get("pressure") or 0,
                mm.get("profileFrame"),
                mm.get("mixTemperature"),
                mm.get("flow") or 0,
            )
        )
    last = rows[-1]
    row["brew_time_s"] = round(last[0], 1)
    row["final_weight"] = round(last[1], 1) if last[1] is not None else ""
    row["first_drip_s"] = next((round(r[0], 1) for r in rows if (r[1] or 0) >= 2), "")
    row["peak_pressure"] = round(max(r[3] for r in rows), 2)
    row["last_frame"] = last[4]
    for index, step in enumerate(steps):
        in_step = [r for r in rows if r[4] == index and r[1] is not None]
        key = step[0] or f"step{index}"
        row[f"w_end_{key}"] = round(in_step[-1][1], 1) if in_step else ""
        row[f"t_end_{key}"] = round(in_step[-1][0], 1) if in_step else ""
        row[f"mix_mean_{key}"] = (
            round(sum(r[5] for r in in_step if r[5] is not None) / len(in_step), 2) if in_step else ""
        )
        if in_step and in_step[-1][0] - in_step[0][0] >= 5:
            row[f"drain_{key}"] = round((in_step[-1][1] - in_step[0][1]) / (in_step[-1][0] - in_step[0][0]), 3)
        else:
            row[f"drain_{key}"] = ""
    water = 0.0
    for a, b in zip(rows, rows[1:]):
        water += b[6] * (b[0] - a[0])
    row["machine_water_ml"] = round(water, 1)
    return row


def main():
    host = sys.argv[1]
    out = Path(sys.argv[2] if len(sys.argv) > 2 else "analysis/data")
    raw = out / "raw"
    raw.mkdir(parents=True, exist_ok=True)
    base = f"http://{host}"

    ids = []
    offset = 0
    while True:
        page = get(base, f"/api/v1/shots?limit={PAGE}&offset={offset}&profileTitle=Filter3")
        ids += [item["id"] for item in page["items"]]
        offset += PAGE
        if offset >= page["total"]:
            break
    print(f"{len(ids)} Filter3 brews listed", flush=True)

    summaries = []
    for n, shot_id in enumerate(ids, 1):
        path = raw / f"{shot_id}.json.gz"
        if path.exists():
            with gzip.open(path, "rt") as f:
                shot = json.load(f)
        else:
            shot = get(base, f"/api/v1/shots/{urllib.parse.quote(shot_id, safe='')}")
            with gzip.open(path, "wt") as f:
                json.dump(shot, f)
            time.sleep(DELAY_S)
        summaries.append(summarise(shot))
        if n % 50 == 0:
            print(f"{n}/{len(ids)}", flush=True)

    keys = []
    for s in summaries:
        keys += [k for k in s if k not in keys]
    with open(out / "summary.csv", "w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=keys)
        writer.writeheader()
        writer.writerows(summaries)
    print(f"Wrote {out / 'summary.csv'} ({len(summaries)} rows)", flush=True)


if __name__ == "__main__":
    main()
