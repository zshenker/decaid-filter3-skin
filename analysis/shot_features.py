"""Compute per-brew features from downloaded Decaid shot records.

Usage: python3 -I analysis/shot_features.py <raw_dir> <out_csv>

Reads every <id>.json.gz written by extract_shots.py and writes one row per
brew with timing, weight, drain-rate, temperature and stop features.
"""

import gzip
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import write_csv  # noqa: E402
from extract_shots import num, profile_fingerprint, ts  # noqa: E402

FIRST_DRIP_G = 2.0
WEIGHT_MARKS = (50, 100, 150, 200, 250, 280, 295)
TIME_MARKS = (30, 60, 100, 150, 200, 250)


def samples_of(shot):
    m = shot.get("measurements") or []
    if not m:
        return []
    t0 = ts(m[0]["machine"]["timestamp"])
    out = []
    for x in m:
        mm = x["machine"]
        sc = x.get("scale") or {}
        out.append(
            {
                "t": (ts(mm["timestamp"]) - t0).total_seconds(),
                "w": sc.get("weight"),
                "flow": mm.get("flow") or 0.0,
                "target_flow": mm.get("targetFlow"),
                "p": mm.get("pressure") or 0.0,
                "frame": mm.get("profileFrame"),
                "mix": mm.get("mixTemperature"),
                "target_mix": mm.get("targetMixTemperature"),
            }
        )
    return out


def weight_at(samples, t):
    best = None
    for s in samples:
        if s["w"] is None:
            continue
        if s["t"] > t:
            break
        best = s["w"]
    return best


def water_series(samples):
    water = [0.0]
    for a, b in zip(samples, samples[1:]):
        water.append(water[-1] + b["flow"] * (b["t"] - a["t"]))
    return water


def max_slope(samples, window_s=5.0):
    pts = [(s["t"], s["w"]) for s in samples if s["w"] is not None]
    best = None
    best_t = None
    j = 0
    for i in range(len(pts)):
        while pts[i][0] - pts[j][0] > window_s:
            j += 1
        dt = pts[i][0] - pts[j][0]
        if dt >= window_s * 0.8:
            slope = (pts[i][1] - pts[j][1]) / dt
            if best is None or slope > best:
                best, best_t = slope, pts[i][0]
    return best, best_t


def classify_stop(reason, final_w, actual_yield, stop_w, brew_t, time_end):
    reached = stop_w > 0 and final_w is not None and final_w >= stop_w - 1
    reached_lenient = stop_w > 0 and (
        (final_w is not None and final_w >= stop_w - 5) or (actual_yield or 0) >= stop_w - 1
    )
    full_time = time_end > 0 and brew_t >= time_end - 5
    if reason == "targetWeight":
        strict = "weight"
    elif reason in ("apiStop", "appStop"):
        strict = "manual"
    elif reached:
        strict = "weight"
    elif full_time:
        strict = "time"
    elif reason == "machineEnded":
        strict = "manual"
    else:
        strict = "unknown"
    if strict in ("weight", "manual") and reason:
        lenient = strict
    elif reached_lenient and not full_time:
        lenient = "weight"
    elif full_time:
        lenient = "time"
    else:
        lenient = "early"
    return strict, lenient


def features(shot):
    wf = shot.get("workflow") or {}
    profile = wf.get("profile") or {}
    ctx = wf.get("context") or {}
    ann = shot.get("annotations") or {}
    fp, steps = profile_fingerprint(profile)
    time_end = sum(s[1] for s in steps)
    stop_w = num(ctx.get("targetYield")) or num(profile.get("target_weight"))
    row = {
        "id": shot["id"],
        "ts": ts(shot["timestamp"]).timestamp(),
        "source": "de1app" if shot["id"].startswith("de1app-") else "decaid",
        "profile_hash": wf.get("profileHash") or "",
        "profile_fp": fp,
        "n_steps": len(steps),
        "step_names": "|".join(str(s[0]) for s in steps),
        "time_end_s": time_end,
        "stop_weight": stop_w,
        "ann_dose": num(ann.get("actualDoseWeight")) or None,
        "ctx_dose": num(ctx.get("targetDoseWeight")) or None,
        "ann_yield": num(ann.get("actualYield")) or None,
        "ann_tds": num(ann.get("drinkTds")) or None,
        "ann_ey": num(ann.get("drinkEy")) or None,
        "ann_enjoyment": num(ann.get("enjoyment")) or None,
        "ann_notes_len": len(ann.get("espressoNotes") or ""),
        "ctx_grind": ctx.get("grinderSetting") or "",
        "has_coffee_name": bool(ctx.get("coffeeName")),
        "stop_reason_field": shot.get("stopReason") or "",
        "has_filter3_extras": bool(((ann.get("extras") or {}).get("filter3"))),
    }
    samples = samples_of(shot)
    row["samples"] = len(samples)
    if not samples:
        return row
    with_w = [s for s in samples if s["w"] is not None]
    row["scale_frac"] = round(len(with_w) / len(samples), 3)
    last = samples[-1]
    brew_t = last["t"]
    final_w = with_w[-1]["w"] if with_w else None
    row["brew_time_s"] = round(brew_t, 1)
    row["final_weight"] = round(final_w, 1) if final_w is not None else None
    row["max_weight"] = round(max(s["w"] for s in with_w), 1) if with_w else None
    row["min_weight"] = round(min(s["w"] for s in with_w), 1) if with_w else None
    row["last_frame"] = last["frame"]
    row["first_drip_s"] = next((round(s["t"], 1) for s in with_w if s["w"] >= FIRST_DRIP_G), None)
    row["peak_pressure"] = round(max(s["p"] for s in samples), 2)
    strict, lenient = classify_stop(
        row["stop_reason_field"], final_w, row["ann_yield"], stop_w, brew_t, time_end
    )
    row["stop_strict"] = strict
    row["stop_kind"] = lenient
    for mark in WEIGHT_MARKS:
        row[f"t_w{mark}"] = next((round(s["t"], 1) for s in with_w if s["w"] >= mark), None)
    water = water_series(samples)
    for mark in TIME_MARKS:
        w = weight_at(samples, mark) if brew_t >= mark else None
        row[f"w_t{mark}"] = round(w, 1) if w is not None else None
        idx = next((i for i, s in enumerate(samples) if s["t"] >= mark), None)
        row[f"water_t{mark}"] = round(water[idx], 1) if idx is not None else None
    row["water_total"] = round(water[-1], 1)
    tail = [s for s in with_w if s["t"] >= brew_t - 15]
    if len(tail) >= 2 and tail[-1]["t"] - tail[0]["t"] >= 8:
        row["drain_last15"] = round((tail[-1]["w"] - tail[0]["w"]) / (tail[-1]["t"] - tail[0]["t"]), 3)
    slope, slope_t = max_slope(samples)
    row["peak_drain"] = round(slope, 3) if slope is not None else None
    row["peak_drain_t"] = round(slope_t, 1) if slope_t is not None else None
    pour = [s for s in samples if s["frame"] is not None and s["frame"] >= 2 and s["mix"]]
    row["mix_mean_pour"] = round(sum(s["mix"] for s in pour) / len(pour), 2) if pour else None
    row["mix_err_pour"] = (
        round(sum(s["mix"] - (s["target_mix"] or s["mix"]) for s in pour) / len(pour), 2) if pour else None
    )
    for index, step in enumerate(steps):
        key = (step[0] or f"step{index}").lower().replace(" ", "")
        in_step = [s for s in samples if s["frame"] == index]
        in_w = [s for s in in_step if s["w"] is not None]
        row[f"prog_flow_{key}"] = step[2]
        if not in_step:
            continue
        row[f"t0_{key}"] = round(in_step[0]["t"], 1)
        row[f"t1_{key}"] = round(in_step[-1]["t"], 1)
        row[f"flow_{key}"] = round(sum(s["flow"] for s in in_step) / len(in_step), 3)
        row[f"pmax_{key}"] = round(max(s["p"] for s in in_step), 2)
        if in_w:
            row[f"w1_{key}"] = round(in_w[-1]["w"], 1)
        if len(in_w) >= 2 and in_w[-1]["t"] - in_w[0]["t"] >= 5:
            row[f"drain_{key}"] = round((in_w[-1]["w"] - in_w[0]["w"]) / (in_w[-1]["t"] - in_w[0]["t"]), 3)
    if row.get("drain_wet3") is not None and row.get("prog_flow_wet3"):
        row["drain_ratio_wet3"] = round(row["drain_wet3"] / row["prog_flow_wet3"], 3)
    return row


def main():
    raw = Path(sys.argv[1])
    out = Path(sys.argv[2])
    rows = []
    for path in sorted(raw.glob("*.json.gz")):
        try:
            with gzip.open(path, "rt") as f:
                shot = json.load(f)
        except (OSError, EOFError, json.JSONDecodeError) as error:
            print(f"skip {path.name}: {error}")
            continue
        rows.append(features(shot))
    rows.sort(key=lambda r: r["ts"])
    write_csv(out, rows)
    print(f"{len(rows)} brews -> {out}")


if __name__ == "__main__":
    main()
