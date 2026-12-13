"""Flatten a Beanconqueror export into one CSV row per brew.

Usage: python3 -I analysis/bc_load.py <export_dir> <out_csv>

<export_dir> holds Beanconqueror.json and optional Beanconqueror_Brews_*.json.
Free text (notes) is reduced to its length; the output stays in the
git-ignored data folder.
"""

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import write_csv  # noqa: E402

FILTER3_PATTERN = re.compile(r"filter\s*3", re.I)


def parse_date(value):
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def parse_grind(value):
    text = (value or "").strip().replace(",", ".")
    match = re.match(r"^\s*(-?\d+(?:\.\d+)?)\s*(.*)$", text)
    if not match:
        return None, text
    return float(match.group(1)), match.group(2).strip()


def is_filter3(prep):
    if FILTER3_PATTERN.search(prep.get("name") or ""):
        return True
    return prep.get("type") == "DECENT_ESPRESSO" and prep.get("style_type") == "POUR OVER"


def bean_row(bean):
    info = [i for i in bean.get("bean_information") or [] if i]
    first = info[0] if info else {}
    return {
        "bean_name": bean.get("name") or "",
        "roaster": bean.get("roaster") or "",
        "roast": bean.get("roast") or "",
        "roast_range": bean.get("roast_range") or 0,
        "roasting_type": bean.get("bean_roasting_type") or "",
        "bean_mix": bean.get("beanMix") or "",
        "decaf": bool(bean.get("decaffeinated")),
        "roast_ts": parse_date(bean.get("roastingDate")),
        "frozen_ts": parse_date(bean.get("frozenDate")),
        "unfrozen_ts": parse_date(bean.get("unfrozenDate")),
        "country": first.get("country") or "",
        "processing": first.get("processing") or "",
        "variety": first.get("variety") or "",
        "elevation": first.get("elevation") or "",
    }


def main():
    src = Path(sys.argv[1])
    out = Path(sys.argv[2])
    main_doc = json.loads((src / "Beanconqueror.json").read_text())
    brews = list(main_doc.get("BREWS") or [])
    for extra in sorted(src.glob("Beanconqueror_Brews_*.json")):
        brews += json.loads(extra.read_text())
    preps = {p["config"]["uuid"]: p for p in main_doc.get("PREPARATION") or []}
    mills = {m["config"]["uuid"]: m.get("name") or "" for m in main_doc.get("MILL") or []}
    beans = {b["config"]["uuid"]: bean_row(b) for b in main_doc.get("BEANS") or []}

    seen = set()
    rows = []
    for brew in brews:
        uuid = brew["config"]["uuid"]
        if uuid in seen:
            continue
        seen.add(uuid)
        prep = preps.get(brew.get("method_of_preparation"), {})
        grind, letter = parse_grind(brew.get("grind_size"))
        ts = brew["config"]["unix_timestamp"]
        dose = brew.get("grind_weight") or 0
        bev = brew.get("brew_beverage_quantity") or 0
        tds = brew.get("tds") or 0
        bean = beans.get(brew.get("bean"), {})
        roast_ts = bean.get("roast_ts")
        age = (ts - roast_ts) / 86400 if roast_ts else None
        frozen_days = 0.0
        if bean.get("frozen_ts"):
            thaw = bean.get("unfrozen_ts") or ts
            frozen_days = max(0.0, (min(thaw, ts) - bean["frozen_ts"]) / 86400)
        row = {
            "bc_uuid": uuid,
            "ts": ts,
            "iso_utc": datetime.fromtimestamp(ts, timezone.utc).isoformat(),
            "prep_name": prep.get("name") or "",
            "prep_type": prep.get("type") or "",
            "is_filter3": is_filter3(prep),
            "mill": mills.get(brew.get("mill"), ""),
            "grind_raw": brew.get("grind_size") or "",
            "grind": grind,
            "grind_letter": letter,
            "dose": dose or None,
            "water_in": brew.get("brew_quantity") or None,
            "beverage": bev or None,
            "brew_time_bc": brew.get("brew_time") or None,
            "first_drip_bc": brew.get("coffee_first_drip_time") or None,
            "tds": tds or None,
            "ey": round(tds * bev / dose, 2) if tds and bev and dose else None,
            "rating": brew.get("rating") if (brew.get("rating") or 0) > 0 else None,
            "note_len": len(brew.get("note") or ""),
            "bean_uuid": brew.get("bean") or "",
            "age_days": round(age, 1) if age is not None else None,
            "frozen_days": round(frozen_days, 1),
            "age_eff_days": round(age - frozen_days, 1) if age is not None else None,
        }
        row.update({k: v for k, v in bean.items() if not k.endswith("_ts")})
        row["roast_date"] = (
            datetime.fromtimestamp(roast_ts, timezone.utc).date().isoformat() if roast_ts else ""
        )
        rows.append(row)
    rows.sort(key=lambda r: r["ts"])
    write_csv(out, rows)
    print(f"{len(rows)} brews, {sum(r['is_filter3'] for r in rows)} Filter3 -> {out}")


if __name__ == "__main__":
    main()
