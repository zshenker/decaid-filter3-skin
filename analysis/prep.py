"""Load matched brews, clean them and derive analysis columns.

Imported by analyse.py and model.py; not a command.
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import fnum, median, read_csv  # noqa: E402

EY_TARGET = (22.0, 23.0)
TDS_TARGET = (1.4, 1.5)
EY_MID = sum(EY_TARGET) / 2
VALID_TDS = (0.8, 2.5)
VALID_EY = (15.0, 28.0)
GRIND_LETTERS = ("F", "FNew")
MIN_RATE_GS = 0.3


REF_WEIGHT_G = 295.0


def projected_t_ref(row):
    """Time the cup reached (or would have reached) REF_WEIGHT_G."""
    if row.get("t_w295") is not None:
        return row["t_w295"]
    brew_t = row["brew_time_s"]
    final_w = row["final_weight"]
    if brew_t is None or final_w is None or row["stop_kind"] not in ("weight", "time"):
        return None
    rate = max(row.get("drain_last15") or 0.0, MIN_RATE_GS)
    return brew_t + max(0.0, REF_WEIGHT_G - final_w) / rate


def quality_flags(row):
    flags = []
    if row["brew_time_s"] is None or row["brew_time_s"] < 120:
        flags.append("aborted")
    if row["final_weight"] is None or row["final_weight"] < 150:
        flags.append("low_final_weight")
    if (row["min_weight"] or 0) < -5 or (row["max_weight"] or 0) > 400:
        flags.append("scale_range")
    if row["first_drip_s"] is None or row["first_drip_s"] < 1:
        flags.append("scale_not_tared")
    if row["stop_kind"] == "early":
        flags.append("stopped_early")
    return flags


NUMERIC = (
    "ts brew_time_s final_weight max_weight min_weight first_drip_s peak_pressure stop_weight time_end_s "
    "drain_wet3 drain_ratio_wet3 drain_wet2 drain_wet1a drain_wet1b drain_last15 peak_drain peak_drain_t "
    "mix_mean_pour mix_err_pour ann_yield ann_dose ann_tds ann_ey ann_enjoyment "
    "w_t30 w_t60 w_t100 w_t150 w_t200 w_t250 t_w50 t_w100 t_w150 t_w200 t_w250 t_w280 t_w295 "
    "water_t30 water_t100 water_total match_delay_s match_drip_g "
    "bc_ts bc_grind bc_dose bc_beverage bc_tds bc_ey bc_age_days bc_age_eff_days bc_roast_range bc_rating"
).split()


def load(data_dir):
    rows = read_csv(Path(data_dir) / "matched.csv")
    for r in rows:
        for k in NUMERIC:
            r[k] = fnum(r.get(k))
        r["matched"] = r.get("matched") == "True"
        r["flags"] = quality_flags(r)
        r["valid"] = not r["flags"]
        r["t_stop"] = projected_t_ref(r)
        letter = (r.get("bc_grind_letter") or "").replace(" ", "")
        r["grind"] = r["bc_grind"] if r["matched"] and letter in GRIND_LETTERS else None
        r["group"] = f"{r.get('bc_bean_uuid')}|{r.get('bc_mill')}|{letter}" if r["matched"] else None
        r["group_fp"] = f"{r['group']}|{r['profile_fp']}|{r['stop_weight']}" if r["matched"] else None
        tds = r["bc_tds"]
        r["tds"] = tds if tds is not None and VALID_TDS[0] <= tds <= VALID_TDS[1] else None
        dose = r["bc_dose"] if r["bc_dose"] and 12 <= r["bc_dose"] <= 30 else None
        r["dose"] = dose
        bev = r["bc_beverage"] if r["bc_beverage"] and 200 <= r["bc_beverage"] <= 400 else None
        r["beverage"] = bev
        r["post_stop_drip"] = (bev - r["final_weight"]) if bev and r["final_weight"] else None
        ey = r["tds"] * bev / dose if r["tds"] and bev and dose else None
        r["ey"] = ey if ey is not None and VALID_EY[0] <= ey <= VALID_EY[1] else None
        r["ey_dev"] = abs(r["ey"] - EY_MID) if r["ey"] is not None else None
        r["ey_in_target"] = (EY_TARGET[0] <= r["ey"] <= EY_TARGET[1]) if r["ey"] is not None else None
        r["ratio"] = bev / dose if bev and dose else None
        r["time_ended"] = 1.0 if r["stop_kind"] == "time" else 0.0 if r["stop_kind"] == "weight" else None
    rows.sort(key=lambda r: r["ts"])
    return rows


def groups_of(rows, key="group"):
    out = {}
    for r in rows:
        if r.get(key):
            out.setdefault(r[key], []).append(r)
    return out


def demean(rows, xkey, ykey, key="group_fp", min_n=3):
    xs, ys, ng = [], [], 0
    for members in groups_of(rows, key).values():
        pts = [(m[xkey], m[ykey]) for m in members if m.get(xkey) is not None and m.get(ykey) is not None]
        if len(pts) < min_n:
            continue
        mx = sum(p[0] for p in pts) / len(pts)
        my = sum(p[1] for p in pts) / len(pts)
        if all(p[0] == pts[0][0] for p in pts):
            continue
        ng += 1
        xs += [p[0] - mx for p in pts]
        ys += [p[1] - my for p in pts]
    return xs, ys, ng


def drip_median(rows):
    return median([r["post_stop_drip"] for r in rows if r["post_stop_drip"] is not None])
