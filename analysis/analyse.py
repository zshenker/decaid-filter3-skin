"""Describe data quality and what drives extraction in matched Filter3 brews.

Usage: python3 -I analysis/analyse.py <data_dir>

Needs matched.csv and match_stats.json (from match.py) in <data_dir>.
Writes analysis_results.md and consecutive_pairs.csv there.
"""

import collections
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (  # noqa: E402
    bootstrap_ci,
    fmt,
    mean,
    median,
    ols,
    pearson,
    quantile,
    sd,
    spearman,
    theil_sen,
    write_csv,
)
from prep import EY_MID, EY_TARGET, demean, groups_of, load  # noqa: E402

OUT = []


def say(line=""):
    OUT.append(line)


def table(headers, rows):
    say("| " + " | ".join(headers) + " |")
    say("|" + "---|" * len(headers))
    for row in rows:
        say("| " + " | ".join(fmt(v) if not isinstance(v, str) else v for v in row) + " |")
    say()


def month(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m")


def quarter(ts):
    d = datetime.fromtimestamp(ts, timezone.utc)
    return f"{d.year}Q{(d.month - 1) // 3 + 1}"


def share(rows, pred):
    return round(sum(1 for r in rows if pred(r)) / len(rows), 2) if rows else None


def section_match(data_dir, rows):
    stats = json.loads((Path(data_dir) / "match_stats.json").read_text())
    say("## 1. Matching")
    say("```")
    say(json.dumps(stats, indent=2))
    say("```")
    by_q = collections.defaultdict(list)
    for r in rows:
        by_q[quarter(r["ts"])].append(r)
    table(
        ["quarter", "shots", "valid", "matched", "matched (valid)", "ambiguous", "yield mismatch"],
        [
            [
                q,
                len(v),
                sum(r["valid"] for r in v),
                share(v, lambda r: r["matched"]),
                share([r for r in v if r["valid"]], lambda r: r["matched"]),
                sum(r.get("match_ambiguous") == "True" for r in v),
                sum(r.get("match_yield_mismatch") == "True" for r in v),
            ]
            for q, v in sorted(by_q.items())
        ],
    )
    um = [r for r in rows if not r["matched"]]
    say(f"Unmatched shots: {len(um)}; flagged invalid among them: {sum(not r['valid'] for r in um)}.")
    flags = collections.Counter(f for r in um for f in r["flags"])
    say(f"Flags among unmatched: {dict(flags)}")
    say()


def section_quality(rows):
    say("## 2. Data quality")
    by_q = collections.defaultdict(list)
    for r in rows:
        by_q[quarter(r["ts"])].append(r)
    say("Coverage by quarter (share of shots).")
    table(
        ["quarter", "n", "scale ok", "first drip", "matched", "BC grind", "BC dose", "BC cup g", "BC TDS", "EY",
         "roast date", "Decaid yield", "Decaid TDS", "Decaid enjoyment", "Decaid notes"],
        [
            [
                q,
                len(v),
                share(v, lambda r: "scale_range" not in r["flags"]),
                share(v, lambda r: "scale_not_tared" not in r["flags"]),
                share(v, lambda r: r["matched"]),
                share(v, lambda r: r["grind"] is not None),
                share(v, lambda r: r["dose"] is not None),
                share(v, lambda r: r["beverage"] is not None),
                share(v, lambda r: r["tds"] is not None),
                share(v, lambda r: r["ey"] is not None),
                share(v, lambda r: r["bc_age_days"] is not None),
                share(v, lambda r: r["ann_yield"] is not None),
                share(v, lambda r: r["ann_tds"] is not None),
                share(v, lambda r: r["ann_enjoyment"] is not None),
                share(v, lambda r: (r.get("ann_notes_len") or "0") != "0"),
            ]
            for q, v in sorted(by_q.items())
        ],
    )
    say("Profile versions (fingerprint of step name/seconds/flow/temperature/volume).")
    prof = collections.defaultdict(list)
    for r in rows:
        prof[(r["profile_fp"], r["profile_hash"], r["step_names"], r["time_end_s"], r["stop_weight"])].append(r)
    table(
        ["fingerprint", "profile hash", "steps", "time end s", "stop g", "n", "first", "last"],
        [
            [k[0], k[1], k[2], k[3], k[4], len(v), month(v[0]["ts"]), month(v[-1]["ts"])]
            for k, v in sorted(prof.items(), key=lambda kv: kv[1][0]["ts"])
        ],
    )
    flags = collections.Counter(f for r in rows for f in r["flags"])
    say(f"Quality flags over {len(rows)} shots: {dict(flags)}; valid: {sum(r['valid'] for r in rows)}.")
    bad_tds = [r for r in rows if r["bc_tds"] and r["tds"] is None]
    say(f"BC TDS values outside 0.8-2.5 (typos), dropped: {len(bad_tds)} {[r['bc_tds'] for r in bad_tds][:10]}")
    bad_ey = [r for r in rows if r["tds"] and r["beverage"] and r["dose"] and r["ey"] is None]
    say(f"EY outside 15-28 dropped: {len(bad_ey)}")
    say(f"Matched shots with no BC cup weight: {sum(1 for r in rows if r['matched'] and r['beverage'] is None)}")
    groups = groups_of([r for r in rows if r["matched"]])
    sizes = [len(v) for v in groups.values()]
    say(
        f"Bean x grinder groups among matched: {len(groups)}; brews per group median {median(sizes)}, "
        f"quartiles {quantile(sizes, 0.25)}-{quantile(sizes, 0.75)}, max {max(sizes) if sizes else None}."
    )
    mills = collections.Counter((r.get("bc_mill"), r.get("bc_grind_letter")) for r in rows if r["matched"])
    say(f"Grinder/burr labels among matched: {dict(mills)}")
    roast = collections.Counter(r.get("bc_roast") for r in rows if r["matched"])
    say(f"Roast level field among matched: {dict(roast)}")
    say()


def section_stop(rows):
    say("## 3. How brews end")
    valid = [r for r in rows if r["valid"]]
    say(f"Classifier as written in metrics.ts (final weight >= stop - 1 g): {dict(collections.Counter(r['stop_strict'] for r in valid))}")
    say(f"Lenient classifier (final >= stop - 5 g or annotated yield >= stop - 1 g): {dict(collections.Counter(r['stop_kind'] for r in valid))}")
    fw = [r["final_weight"] - r["stop_weight"] for r in valid if r["stop_kind"] == "weight"]
    say(f"Weight-stopped: final scale weight minus stop weight, quantiles 5/50/95 %: {fmt(quantile(fw, .05))} / {fmt(quantile(fw, .5))} / {fmt(quantile(fw, .95))}")
    by_q = collections.defaultdict(list)
    for r in valid:
        by_q[quarter(r["ts"])].append(r)
    table(
        ["quarter", "n", "time-ended share", "median brew s", "median t_stop s", "median first drip s",
         "median Wet3 drain g/s"],
        [
            [q, len(v), share(v, lambda r: r["stop_kind"] == "time"), median([r["brew_time_s"] for r in v]),
             median([r["t_stop"] for r in v]), median([r["first_drip_s"] for r in v]),
             median([r["drain_wet3"] for r in v])]
            for q, v in sorted(by_q.items())
        ],
    )
    by_mill = groups_of([r for r in valid if r["matched"]], "bc_mill")
    table(
        ["grinder", "n", "time-ended share", "median t295 s", "median first drip s", "median g at 100 s",
         "median Wet3 drain g/s", "median EY", "median grind"],
        [
            [m, len(v), share(v, lambda r: r["stop_kind"] == "time"), median([r["t_stop"] for r in v]),
             median([r["first_drip_s"] for r in v]), median([r["w_t100"] for r in v]),
             median([r["drain_wet3"] for r in v]), median([r["ey"] for r in v]), median([r["grind"] for r in v])]
            for m, v in sorted(by_mill.items())
        ],
    )
    for kind in ("weight", "time"):
        sub = [r for r in valid if r["stop_kind"] == kind]
        say(
            f"{kind}-stopped (n={len(sub)}): post-stop drip median {fmt(median([r['post_stop_drip'] for r in sub]))} g, "
            f"cup weight median {fmt(median([r['beverage'] for r in sub]))} g, EY median {fmt(median([r['ey'] for r in sub]))} "
            f"(n={sum(r['ey'] is not None for r in sub)}), TDS median {fmt(median([r['tds'] for r in sub]))}"
        )
    xs, ys, ng = demean(valid, "time_ended", "ey")
    if xs:
        fit = ols(xs, ys)
        say(f"Within bean, time-ended vs weight-stopped EY difference: {fmt(fit['slope'])} %EY (n={fit['n']}, groups={ng}, se {fmt(fit['se'])})")
    xs, ys, ng = demean(valid, "time_ended", "tds")
    if xs:
        fit = ols(xs, ys)
        say(f"Within bean, time-ended vs weight-stopped TDS difference: {fmt(fit['slope'], 3)} (n={fit['n']}, groups={ng}, se {fmt(fit['se'], 3)})")
    say()


FEATURES = [
    ("grind", "grind setting (EG-1 units)"),
    ("dose", "dose g"),
    ("bc_age_days", "bean age days"),
    ("bc_age_eff_days", "bean age minus frozen days"),
    ("brew_time_s", "brew time s"),
    ("t_stop", "time to 295 g (projected if not reached) s"),
    ("t_w200", "time to 200 g s"),
    ("t_w250", "time to 250 g s"),
    ("first_drip_s", "first drip s"),
    ("w_t100", "cup weight at 100 s"),
    ("drain_wet3", "Wet 3 drain g/s"),
    ("drain_ratio_wet3", "Wet 3 drain / programmed flow"),
    ("drain_wet2", "Wet 2 drain g/s"),
    ("peak_drain", "peak 5 s drain g/s"),
    ("peak_pressure", "peak pressure bar"),
    ("mix_mean_pour", "mean mix temp in pours C"),
    ("time_ended", "ended on time (1) vs weight (0)"),
    ("post_stop_drip", "post-stop drip g"),
    ("ratio", "brew ratio cup/dose"),
]


def section_drivers(rows):
    say("## 4. What moves EY and TDS")
    valid = [r for r in rows if r["valid"] and r["matched"]]
    say(f"Valid matched brews: {len(valid)}; with EY: {sum(r['ey'] is not None for r in valid)}; with TDS: {sum(r['tds'] is not None for r in valid)}.")
    say(f"EY distribution: quantiles 10/25/50/75/90 % = {', '.join(fmt(quantile([r['ey'] for r in valid], q)) for q in (.1, .25, .5, .75, .9))}; share in {EY_TARGET}: {share([r for r in valid if r['ey'] is not None], lambda r: r['ey_in_target'])}")
    say(f"TDS distribution: quantiles 10/25/50/75/90 % = {', '.join(fmt(quantile([r['tds'] for r in valid], q), 3) for q in (.1, .25, .5, .75, .9))}")
    say(f"Brew ratio cup/dose median {fmt(median([r['ratio'] for r in valid]))}; dose median {fmt(median([r['dose'] for r in valid]))} g; cup median {fmt(median([r['beverage'] for r in valid]))} g")
    say()
    say("Spearman across all brews, and Pearson within bean x grinder x profile-version group (values centred per group, groups with >= 3 brews).")
    out = []
    for key, label in FEATURES:
        row = [label]
        for target in ("ey", "tds", "t_stop"):
            rho = spearman([r[key] for r in valid], [r[target] for r in valid])
            xs, ys, ng = demean(valid, key, target)
            within = pearson(xs, ys)
            n = sum(1 for r in valid if r[key] is not None and r[target] is not None)
            row += [rho, within, f"{len(xs)}/{ng}" if xs else "0", n]
        out.append(row)
    table(
        ["feature", "EY rho", "EY within r", "within n/groups", "n", "TDS rho", "TDS within r", "within n/groups", "n",
         "t_stop rho", "t_stop within r", "within n/groups", "n"],
        out,
    )
    say("Within-group OLS slopes of EY on candidate signals (per unit).")
    out = []
    for key, label in FEATURES:
        xs, ys, ng = demean(valid, key, "ey")
        fit = ols(xs, ys)
        if fit:
            out.append([label, fit["slope"], fit["se"], fit["n"], ng, theil_sen(xs, ys) if len(xs) < 1500 else None])
    table(["feature", "EY slope", "se", "n", "groups", "Theil-Sen"], out)


def binned(rows, key, target, edges):
    out = []
    for lo, hi in zip(edges, edges[1:]):
        sub = [r for r in rows if r[key] is not None and lo <= r[key] < hi and r[target] is not None]
        out.append((lo, hi, sub))
    return out


def section_windows(rows):
    say("## 5. Where the on-target cups are")
    valid = [r for r in rows if r["valid"] and r["matched"] and r["ey"] is not None]
    for key, edges in (
        ("t_stop", [0, 210, 225, 235, 245, 255, 265, 275, 290, 320, 1000]),
        ("drain_wet3", [0, 1.0, 1.2, 1.4, 1.6, 1.8, 2.0, 2.4, 9]),
        ("w_t100", [0, 60, 70, 80, 90, 100, 110, 400]),
        ("first_drip_s", [0, 7, 9, 11, 13, 16, 100]),
    ):
        rows_out = []
        for lo, hi, sub in binned(valid, key, "ey", edges):
            if not sub:
                continue
            rows_out.append([f"{lo}-{hi}", len(sub), median([r["ey"] for r in sub]), share(sub, lambda r: r["ey_in_target"]),
                             share(sub, lambda r: r["ey"] < EY_TARGET[0]), share(sub, lambda r: r["ey"] > EY_TARGET[1]),
                             median([r["tds"] for r in sub])])
        say(f"EY by {key}:")
        table([key, "n", "median EY", "in 22-23", "below 22", "above 23", "median TDS"], rows_out)
    say("Same, with t_stop and EY centred within bean x grinder group (deviation from the bean's own mean).")
    cent = []
    for members in groups_of(valid, "group_fp").values():
        pts = [m for m in members if m["t_stop"] is not None]
        if len(pts) < 3:
            continue
        mt = mean([m["t_stop"] for m in pts])
        me = mean([m["ey"] for m in pts])
        cent += [(m["t_stop"] - mt, m["ey"] - me) for m in pts]
    rows_out = []
    for lo, hi in zip([-999, -20, -10, -5, 0, 5, 10, 20], [-20, -10, -5, 0, 5, 10, 20, 999]):
        sub = [e for t, e in cent if lo <= t < hi]
        if sub:
            rows_out.append([f"{lo}..{hi}", len(sub), mean(sub), median(sub)])
    table(["t_stop - bean mean (s)", "n", "mean EY - bean mean", "median"], rows_out)


def section_sensitivity(rows):
    say("## 6. Grind sensitivity within bean")
    valid = [r for r in rows if r["valid"] and r["matched"] and r["grind"] is not None]
    signals = ["t_stop", "brew_time_s", "t_w200", "t_w250", "first_drip_s", "w_t100", "drain_wet3", "drain_wet2",
               "peak_drain", "peak_pressure", "post_stop_drip", "time_ended", "ey", "tds"]
    out = []
    for mill in (None, "per-mill"):
        subsets = [("all", valid)] if mill is None else sorted(
            groups_of(valid, "bc_mill").items())
        for name, sub in subsets:
            for sig in signals:
                xs, ys, ng = demean(sub, "grind", sig)
                fit = ols(xs, ys)
                if not fit:
                    continue
                noise = sd(ys)
                out.append([name, sig, fit["slope"] / 10, (fit["se"] or 0) / 10, theil_sen(xs, ys) / 10 if len(xs) < 1500 and theil_sen(xs, ys) is not None else None,
                            fit["n"], ng, noise, abs(fit["slope"] / 10) / noise if noise else None])
    table(["subset", "signal", "per 0.1 step (OLS)", "se", "per 0.1 step (Theil-Sen)", "n", "groups", "within-group SD",
           "|slope| / SD"], out)
    per_group = []
    for g, members in groups_of(valid, "group_fp").items():
        pts = [(m["grind"], m["t_stop"]) for m in members if m["t_stop"] is not None]
        gr = [p[0] for p in pts]
        if len(pts) >= 4 and max(gr) - min(gr) >= 0.3:
            fit = ols([p[0] for p in pts], [p[1] for p in pts])
            if fit:
                per_group.append(fit["slope"] / 10)
    say(f"Per-group t_stop slopes (groups with >= 4 brews and >= 0.3 grind range): n={len(per_group)}, median {fmt(median(per_group))} s per 0.1, IQR {fmt(quantile(per_group, .25))}..{fmt(quantile(per_group, .75))}, share negative {share(per_group, lambda v: v < 0) if per_group else None}, bootstrap 95% CI of median {bootstrap_ci(per_group)}")
    say()
    say("Bean age at fixed grind: within-group regression of t_stop on age using only same-grind runs.")
    xs, ys = [], []
    for members in groups_of(valid, "group_fp").values():
        by_grind = collections.defaultdict(list)
        for m in members:
            if m["t_stop"] is not None and m["bc_age_days"] is not None:
                by_grind[m["grind"]].append(m)
        for same in by_grind.values():
            if len(same) >= 2:
                ma = mean([m["bc_age_days"] for m in same])
                mt = mean([m["t_stop"] for m in same])
                xs += [m["bc_age_days"] - ma for m in same]
                ys += [m["t_stop"] - mt for m in same]
    fit = ols(xs, ys)
    if fit:
        say(f"t_stop change per day of bean age at fixed grind: {fmt(fit['slope'], 3)} s/day (se {fmt(fit['se'], 3)}, n={fit['n']})")
    xs, ys = [], []
    for members in groups_of(valid, "group_fp").values():
        pts = [(m["bc_age_days"], m["grind"]) for m in members if m["bc_age_days"] is not None]
        if len(pts) >= 3:
            ma = mean([p[0] for p in pts])
            mg = mean([p[1] for p in pts])
            xs += [p[0] - ma for p in pts]
            ys += [p[1] - mg for p in pts]
    fit = ols(xs, ys)
    if fit:
        say(f"Grind change per day of bean age chosen by the user (within group): {fmt(fit['slope'], 4)} units/day (se {fmt(fit['se'], 4)}, n={fit['n']})")
    say()


def consecutive_pairs(rows):
    pairs = []
    for members in groups_of([r for r in rows if r["matched"]]).values():
        members.sort(key=lambda r: r["ts"])
        for a, b in zip(members, members[1:]):
            if a["grind"] is None or b["grind"] is None:
                continue
            if b["ts"] - a["ts"] > 21 * 86400:
                continue
            if a["profile_fp"] != b["profile_fp"] or a["stop_weight"] != b["stop_weight"]:
                continue
            if abs(b["grind"] - a["grind"]) > 1.5:
                continue
            pairs.append((a, b))
    return pairs


def section_adjustments(rows, data_dir):
    say("## 7. How the user adjusted grind between consecutive brews of the same bean")
    pairs = consecutive_pairs(rows)
    deltas = [round(b["grind"] - a["grind"], 2) for a, b in pairs]
    say(f"Consecutive same-bean pairs (<= 21 days apart): {len(pairs)}. Grind change distribution: {sorted(collections.Counter(deltas).items())}")
    valid_pairs = [(a, b) for a, b in pairs if a["valid"] and b["valid"]]

    def label(d):
        return "finer" if d < -1e-9 else "coarser" if d > 1e-9 else "same"

    out = []
    for cond, pred in (
        ("ended on time", lambda a: a["stop_kind"] == "time"),
        ("t_stop < 235 s", lambda a: a["t_stop"] is not None and a["t_stop"] < 235),
        ("t_stop 235-260 s", lambda a: a["t_stop"] is not None and 235 <= a["t_stop"] < 260),
        ("t_stop >= 260 s (weight)", lambda a: a["t_stop"] is not None and a["t_stop"] >= 260 and a["stop_kind"] == "weight"),
        ("EY < 22", lambda a: a["ey"] is not None and a["ey"] < 22),
        ("EY 22-23", lambda a: a["ey"] is not None and 22 <= a["ey"] <= 23),
        ("EY > 23", lambda a: a["ey"] is not None and a["ey"] > 23),
        ("all", lambda a: True),
    ):
        sub = [(a, b) for a, b in valid_pairs if pred(a)]
        c = collections.Counter(label(b["grind"] - a["grind"]) for a, b in sub)
        out.append([cond, len(sub), c["finer"], c["same"], c["coarser"]])
    table(["previous brew", "pairs", "next finer", "same", "next coarser"], out)
    say("Did the change help? EY distance from 22.5 % (|EY - 22.5|), next minus previous; negative = closer to target.")
    out = []
    for name in ("finer", "same", "coarser"):
        sub = [(a, b) for a, b in valid_pairs if label(b["grind"] - a["grind"]) == name and a["ey"] is not None and b["ey"] is not None]
        out.append([name, len(sub), mean([b["ey_dev"] - a["ey_dev"] for a, b in sub]), mean([b["ey"] - a["ey"] for a, b in sub]),
                    mean([b["t_stop"] - a["t_stop"] for a, b in sub if a["t_stop"] and b["t_stop"]])])
    table(["user change", "pairs with EY both", "mean change in |EY-22.5|", "mean change in EY", "mean change in t_stop s"], out)
    write_csv(Path(data_dir) / "consecutive_pairs.csv", [
        {
            "group": a["group"], "a_id": a["id"], "b_id": b["id"], "days": round((b["ts"] - a["ts"]) / 86400, 2),
            "grind_a": a["grind"], "grind_b": b["grind"], "t_stop_a": a["t_stop"], "t_stop_b": b["t_stop"],
            "stop_a": a["stop_kind"], "stop_b": b["stop_kind"], "ey_a": a["ey"], "ey_b": b["ey"],
            "tds_a": a["tds"], "tds_b": b["tds"], "dose_a": a["dose"], "dose_b": b["dose"],
            "valid": a["valid"] and b["valid"],
        }
        for a, b in pairs
    ])


def section_start(rows):
    say("## 8. Starting grind for a new bean")
    matched = [r for r in rows if r["matched"] and r["grind"] is not None]
    out = []
    firsts = []
    for g, members in groups_of(matched).items():
        members.sort(key=lambda r: r["ts"])
        if len(members) < 3:
            continue
        settled = median([m["grind"] for m in members[-3:]])
        first = members[0]
        firsts.append((first, settled, members))
    by_mill = collections.defaultdict(list)
    for first, settled, members in firsts:
        by_mill[first.get("bc_mill")].append((first, settled, members))
    for mill, items in sorted(by_mill.items()):
        out.append([mill, len(items), median([s for _, s, _ in items]), quantile([s for _, s, _ in items], .25),
                    quantile([s for _, s, _ in items], .75), median([f["grind"] - s for f, s, _ in items]),
                    median([abs(f["grind"] - s) for f, s, _ in items])])
    table(["grinder", "beans (>=3 brews)", "settled grind median", "p25", "p75", "first - settled median",
           "|first - settled| median"], out)
    ages = [(f["bc_age_days"], s) for f, s, _ in firsts if f["bc_age_days"] is not None]
    say(f"Spearman(bean age at first brew, settled grind): {fmt(spearman([a for a, _ in ages], [s for _, s in ages]))} (n={len(ages)})")
    for key in ("bc_roast", "bc_roasting_type", "bc_processing"):
        c = collections.defaultdict(list)
        for f, s, _ in firsts:
            c[f.get(key) or "unknown"].append(s)
        say(f"Settled grind by {key}: " + ", ".join(f"{k}: {fmt(median(v))} (n={len(v)})" for k, v in sorted(c.items())))
    say()


def main():
    data_dir = sys.argv[1]
    rows = load(data_dir)
    say("# Filter3 analysis results (generated)")
    say()
    section_match(data_dir, rows)
    section_quality(rows)
    section_stop(rows)
    section_drivers(rows)
    section_windows(rows)
    section_sensitivity(rows)
    section_adjustments(rows, data_dir)
    section_start(rows)
    (Path(data_dir) / "analysis_results.md").write_text("\n".join(OUT) + "\n")
    print("\n".join(OUT))


if __name__ == "__main__":
    main()
