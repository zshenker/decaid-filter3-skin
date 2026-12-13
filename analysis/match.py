"""Pair Decaid Filter3 brews with Beanconqueror Filter3 log entries.

Usage: python3 -I analysis/match.py <shot_features.csv> <bc_brews.csv> <out_dir>

Both lists are time ordered, so pairs are found with an order-preserving
alignment (like sequence alignment) that maximises a score built from the
logging delay (Beanconqueror time minus shot start) and from agreement between
the cup weight logged in Beanconqueror and the final scale weight on the DE1.
Writes matched.csv (one row per shot, Beanconqueror columns prefixed bc_) and
match_stats.json.
"""

import bisect
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import fnum, median, quantile, read_csv, write_csv  # noqa: E402

CORE = (-180, 1800)
OUTER = (-900, 3600)
DRIP_OK = (-5, 70)


def time_score(d):
    if CORE[0] <= d <= CORE[1]:
        return 2.0 - abs(d - 300) / 3600
    if OUTER[0] <= d < CORE[0]:
        return 1.0 * (d - OUTER[0]) / (CORE[0] - OUTER[0])
    if CORE[1] < d <= OUTER[1]:
        return 1.0 * (OUTER[1] - d) / (OUTER[1] - CORE[1])
    return 0.0


def yield_score(shot, bc):
    fw = fnum(shot.get("final_weight"))
    bev = fnum(bc.get("beverage"))
    if fw is None or bev is None:
        return 0.0, None
    drip = bev - fw
    return (0.5 if DRIP_OK[0] <= drip <= DRIP_OK[1] else -0.75), drip


def candidates(shots, bcs):
    keys = [fnum(b["ts"]) for b in bcs]
    out = {}
    for i, s in enumerate(shots):
        t = fnum(s["ts"])
        j = bisect.bisect_left(keys, t + OUTER[0])
        while j < len(bcs) and keys[j] <= t + OUTER[1]:
            d = keys[j] - t
            ts_ = time_score(d)
            if ts_ > 0:
                ys, _ = yield_score(s, bcs[j])
                if ts_ + ys > 0:
                    out[(i, j)] = ts_ + ys
            j += 1
    return out


def align(n, m, weights):
    by_i = {}
    for (i, j), w in weights.items():
        by_i.setdefault(i, []).append((j, w))
    prev = [0.0] * (m + 1)
    back = []
    for i in range(1, n + 1):
        cur = [0.0] * (m + 1)
        choice = bytearray(m + 1)
        cand = dict(by_i.get(i - 1, []))
        for j in range(1, m + 1):
            best, how = prev[j], 0
            if cur[j - 1] > best:
                best, how = cur[j - 1], 1
            w = cand.get(j - 1)
            if w is not None and prev[j - 1] + w > best:
                best, how = prev[j - 1] + w, 2
            cur[j] = best
            choice[j] = how
        back.append(choice)
        prev = cur
    pairs = []
    i, j = n, m
    while i > 0 and j > 0:
        how = back[i - 1][j]
        if how == 2:
            pairs.append((i - 1, j - 1))
            i, j = i - 1, j - 1
        elif how == 1:
            j -= 1
        else:
            i -= 1
    return pairs[::-1]


def main():
    shots = read_csv(sys.argv[1])
    bc_all = read_csv(sys.argv[2])
    out = Path(sys.argv[3])
    shots.sort(key=lambda r: fnum(r["ts"]))
    bcs = sorted((r for r in bc_all if r["is_filter3"] == "True"), key=lambda r: fnum(r["ts"]))
    others = [r for r in bc_all if r["is_filter3"] != "True"]

    weights = candidates(shots, bcs)
    pairs = align(len(shots), len(bcs), weights)
    matched = dict(pairs)

    per_shot = {}
    per_bc = {}
    for (i, j) in weights:
        d = fnum(bcs[j]["ts"]) - fnum(shots[i]["ts"])
        if CORE[0] <= d <= CORE[1]:
            per_shot[i] = per_shot.get(i, 0) + 1
            per_bc[j] = per_bc.get(j, 0) + 1

    rows = []
    delays = []
    drips = []
    flags = {"yield_mismatch": 0, "outer_window": 0, "ambiguous": 0}
    for i, s in enumerate(shots):
        row = dict(s)
        j = matched.get(i)
        row["matched"] = j is not None
        if j is not None:
            b = bcs[j]
            d = fnum(b["ts"]) - fnum(s["ts"])
            ys, drip = yield_score(s, b)
            row["match_delay_s"] = round(d, 1)
            row["match_drip_g"] = round(drip, 1) if drip is not None else None
            row["match_outer"] = not (CORE[0] <= d <= CORE[1])
            row["match_yield_mismatch"] = ys < 0
            row["match_ambiguous"] = per_shot.get(i, 0) > 1 or per_bc.get(j, 0) > 1
            delays.append(d)
            if drip is not None:
                drips.append(drip)
            flags["yield_mismatch"] += ys < 0
            flags["outer_window"] += row["match_outer"]
            flags["ambiguous"] += row["match_ambiguous"]
            for k, v in b.items():
                row[f"bc_{k}"] = v
        rows.append(row)
    write_csv(out / "matched.csv", rows)

    matched_bc = set(matched.values())
    first_shot = fnum(shots[0]["ts"]) if shots else 0
    last_shot = fnum(shots[-1]["ts"]) if shots else 0
    in_range = [j for j, b in enumerate(bcs) if first_shot - 3600 <= fnum(b["ts"]) <= last_shot + 3600]
    unmatched_bc = [bcs[j] for j in in_range if j not in matched_bc]
    other_near = 0
    okeys = sorted(fnum(o["ts"]) for o in others)
    for i, s in enumerate(shots):
        if i in matched:
            continue
        t = fnum(s["ts"])
        k = bisect.bisect_left(okeys, t + CORE[0])
        if k < len(okeys) and okeys[k] <= t + CORE[1]:
            other_near += 1
    stats = {
        "shots": len(shots),
        "bc_filter3": len(bcs),
        "bc_filter3_in_shot_range": len(in_range),
        "matched": len(pairs),
        "shot_match_rate": round(len(pairs) / len(shots), 3) if shots else None,
        "bc_match_rate_in_range": round(len(pairs) / len(in_range), 3) if in_range else None,
        "delay_s_quantiles": {q: round(quantile(delays, q), 1) for q in (0.05, 0.25, 0.5, 0.75, 0.95)} if delays else {},
        "delay_within_2min": sum(1 for d in delays if -120 <= d <= 120),
        "delay_2_to_30min": sum(1 for d in delays if 120 < d <= 1800),
        "delay_negative_over_2min": sum(1 for d in delays if d < -120),
        "post_stop_drip_median_g": round(median(drips), 1) if drips else None,
        "flags": flags,
        "unmatched_shots_with_other_bc_method_nearby": other_near,
        "unmatched_bc_in_range": len(unmatched_bc),
    }
    (out / "match_stats.json").write_text(json.dumps(stats, indent=2))
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
