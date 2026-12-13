"""Fit and back-test the grind-advice model for the Filter3 skin.

Usage: python3 -I analysis/model.py <data_dir> [split_iso_date]

Model: for each bean (bean x grinder group) keep a running estimate of the
extraction yield the bean gives at its first grind setting, assuming EY moves
linearly with grind (EY_PER_UNIT, fitted). Every brew with a TDS reading updates
the estimate (Kalman filter with a little drift per day); the next grind is
the one whose predicted EY hits the middle of the target band. Machine-only
signals act as a fallback when no TDS reading exists for the bean.

Parameters are fitted on brews before the split date and evaluated on brews
after it (default split: the first brew with a different grinder label).
Writes model.json and model_results.md into <data_dir>.
"""

import collections
import json
import math
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import fmt, mean, median, quantile, sd  # noqa: E402
from prep import EY_MID, EY_TARGET, groups_of, load  # noqa: E402

OUT = []
MAX_DAYS_BETWEEN = 21
MAX_STEPS = 5
MAX_GRIND_JUMP = 1.5
STEP = 0.1


def say(line=""):
    OUT.append(line)


def solve(a, b):
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(m[r][c]))
        m[c], m[p] = m[p], m[c]
        if abs(m[c][c]) < 1e-12:
            return None
        for r in range(n):
            if r != c:
                f = m[r][c] / m[c][c]
                m[r] = [x - f * y for x, y in zip(m[r], m[c])]
    return [m[i][n] / m[i][i] for i in range(n)]


def ols_multi(xrows, ys):
    k = len(xrows[0])
    xtx = [[sum(x[i] * x[j] for x in xrows) for j in range(k)] for i in range(k)]
    xty = [sum(x[i] * y for x, y in zip(xrows, ys)) for i in range(k)]
    beta = solve(xtx, xty)
    if beta is None:
        return None, None
    resid = [y - sum(b * xi for b, xi in zip(beta, x)) for x, y in zip(xrows, ys)]
    s2 = sum(r * r for r in resid) / max(1, len(ys) - k)
    inv = []
    for j in range(k):
        e = [1.0 if i == j else 0.0 for i in range(k)]
        inv.append(solve(xtx, e))
    se = [math.sqrt(s2 * inv[j][j]) for j in range(k)]
    return beta, se


def consecutive(rows):
    out = []
    for members in groups_of([r for r in rows if r["matched"] and r["grind"] is not None]).values():
        members.sort(key=lambda r: r["ts"])
        for a, b in zip(members, members[1:]):
            same_profile = a["profile_fp"] == b["profile_fp"] and a["stop_weight"] == b["stop_weight"]
            same_profile = same_profile and abs(b["grind"] - a["grind"]) <= MAX_GRIND_JUMP
            if b["ts"] - a["ts"] <= MAX_DAYS_BETWEEN * 86400 and a["valid"] and b["valid"] and same_profile:
                out.append((a, b))
    return out


def rtm_corrected(rows, key):
    """Regress next-minus-previous change on grind change, controlling for regression to the bean mean."""
    by_group = groups_of([r for r in rows if r["matched"] and r[key] is not None])
    xs, ys = [], []
    for a, b in consecutive(rows):
        if a[key] is None or b[key] is None:
            continue
        others = [m[key] for m in by_group.get(a["group"], []) if m is not a and m is not b]
        if len(others) < 2:
            continue
        xs.append([1.0, b["grind"] - a["grind"], a[key] - mean(others)])
        ys.append(b[key] - a[key])
    if len(xs) < 10:
        return None
    beta, se = ols_multi(xs, ys)
    return {"n": len(xs), "per_unit": beta[1], "se": se[1], "rtm": beta[2], "rtm_se": se[2]}


def same_grind_noise(rows, key):
    diffs = [b[key] - a[key] for a, b in consecutive(rows)
             if a["grind"] == b["grind"] and a[key] is not None and b[key] is not None]
    return (sd(diffs) / math.sqrt(2) if len(diffs) > 2 else None), len(diffs)


def skip_one(rows, key):
    """Outcome b minus the brew before a, on the grind change a->b, when a kept the grind of the brew before it."""
    xs, ys = [], []
    for members in groups_of([r for r in rows if r["matched"] and r["grind"] is not None]).values():
        members.sort(key=lambda r: r["ts"])
        for z, a, b in zip(members, members[1:], members[2:]):
            if b["ts"] - z["ts"] > 2 * MAX_DAYS_BETWEEN * 86400 or not (z["valid"] and a["valid"] and b["valid"]):
                continue
            if z["grind"] != a["grind"] or z[key] is None or b[key] is None:
                continue
            xs.append(b["grind"] - a["grind"])
            ys.append(b[key] - z[key])
    if len(xs) < 10:
        return None
    beta, se = ols_multi([[1.0, x] for x in xs], ys)
    return {"n": len(xs), "per_unit": beta[1], "se": se[1]}


def stratified_user_moves(rows):
    say("Next-brew EY change by the user's move, within bins of the previous brew's EY:")
    say("| previous EY | move | n | mean previous EY | mean next EY | mean change |")
    say("|---|---|---|---|---|---|")
    pairs = [(a, b) for a, b in consecutive(rows) if a["ey"] is not None and b["ey"] is not None]
    for lo, hi in ((0, 21.5), (21.5, 22), (22, 23), (23, 23.5), (23.5, 99)):
        for move in ("finer", "same", "coarser"):
            sub = [(a, b) for a, b in pairs if lo <= a["ey"] < hi and label(b["grind"] - a["grind"]) == move]
            if len(sub) >= 3:
                say(f"| {lo}-{hi} | {move} | {len(sub)} | {fmt(mean([a['ey'] for a, _ in sub]))} | "
                    f"{fmt(mean([b['ey'] for _, b in sub]))} | {fmt(mean([b['ey'] - a['ey'] for a, b in sub]))} |")
    say()


def effect_by_size(rows):
    say("RTM-adjusted EY change by size of grind change (adjusted = change - c*(previous - bean mean of other brews)):")
    res = rtm_corrected(rows, "ey")
    if not res:
        return
    c = res["rtm"]
    by_group = groups_of([r for r in rows if r["matched"] and r["ey"] is not None])
    buckets = collections.defaultdict(list)
    for a, b in consecutive(rows):
        if a["ey"] is None or b["ey"] is None:
            continue
        others = [m["ey"] for m in by_group.get(a["group"], []) if m is not a and m is not b]
        if len(others) < 2:
            continue
        d = round(b["grind"] - a["grind"], 2)
        key = "<= -0.5" if d <= -0.5 else "-0.4..-0.1" if d < 0 else "0" if d == 0 else "0.1..0.4" if d < 0.5 else ">= 0.5"
        buckets[key].append((b["ey"] - a["ey"]) - c * (a["ey"] - mean(others)))
    say("| grind change | n | mean adjusted EY change | se |")
    say("|---|---|---|---|")
    for key in ("<= -0.5", "-0.4..-0.1", "0", "0.1..0.4", ">= 0.5"):
        v = buckets.get(key, [])
        if v:
            say(f"| {key} | {len(v)} | {fmt(mean(v))} | {fmt(sd(v) / math.sqrt(len(v)) if len(v) > 1 else None)} |")
    say()


class BeanState:
    """Kalman estimate of EY at the bean's first grind setting."""

    def __init__(self, params, first_grind, ts):
        self.p = params
        self.g0 = first_grind
        self.mean = params["prior_mean"]
        self.var = params["prior_sd"] ** 2
        self.ts = ts
        self.n = 0

    def drift(self, ts):
        days = max(0.0, (ts - self.ts) / 86400)
        self.var += self.p["drift_per_day"] * days
        self.ts = ts

    def predict(self, grind):
        return self.mean + self.p["ey_per_unit"] * (grind - self.g0)

    def update(self, grind, ey, ts):
        self.drift(ts)
        z = ey - self.p["ey_per_unit"] * (grind - self.g0)
        noise = self.p["noise_sd"] ** 2
        gain = self.var / (self.var + noise)
        self.mean += gain * (z - self.mean)
        self.var *= 1 - gain
        self.n += 1


def ey_advice(state, grind, params):
    if state is None or state.n == 0:
        return None
    predicted = state.predict(grind)
    sd_pred = math.sqrt(state.var)
    error = predicted - EY_MID
    if abs(error) <= params["deadband"] or abs(error) / sd_pred < params.get("min_z", 0.0):
        return {"direction": "same", "steps": 0, "predicted_ey": predicted, "z": abs(error) / sd_pred}
    beta = params["ey_per_unit"]
    steps = round(-error / beta / STEP) if abs(beta) > 1e-6 else (1 if error > 0 else -1)
    steps = max(-MAX_STEPS, min(MAX_STEPS, steps))
    if steps == 0:
        return {"direction": "same", "steps": 0, "predicted_ey": predicted, "z": abs(error) / sd_pred}
    return {
        "direction": "coarser" if steps > 0 else "finer",
        "steps": steps,
        "predicted_ey": predicted,
        "z": abs(error) / sd_pred,
    }


def machine_advice(r, params):
    m = params["machine"]
    if r["w_t100"] is not None and r["w_t100"] < m["w100_low_g"]:
        return "coarser"
    if r["t_stop"] is not None and r["t_stop"] < m["t295_fast_s"]:
        return "finer"
    return "same"


def current_skin_advice(r):
    score = 0
    stop_w = r["stop_weight"] or 0
    if r["stop_strict"] == "time" and stop_w > 0 and r["final_weight"] is not None and r["final_weight"] < stop_w - 1:
        score += 2
    if r["ey"] is not None:
        if r["ey"] < EY_TARGET[0] - 0.5:
            score -= 1
        elif r["ey"] > EY_TARGET[1] + 0.5:
            score += 1
    return "coarser" if score >= 2 else "finer" if score <= -2 else "same"


def threshold_advice(r):
    if r["ey"] is None:
        return None
    return "finer" if r["ey"] < EY_TARGET[0] else "coarser" if r["ey"] > EY_TARGET[1] else "same"


def label(delta):
    return "finer" if delta < -1e-9 else "coarser" if delta > 1e-9 else "same"


def simulate(rows, params, start_ts=None, end_ts=None):
    """Walk every bean in time order; return per-transition records."""
    records = []
    for members in groups_of([r for r in rows if r["matched"] and r["grind"] is not None]).values():
        members.sort(key=lambda r: r["ts"])
        state = None
        for a, b in zip(members, members[1:] + [None]):
            if state is None:
                state = BeanState(params, a["grind"], a["ts"])
            pre = state.predict(a["grind"]) if state.n else None
            pre_sd = math.sqrt(state.var) if state.n else None
            if a["ey"] is not None and a["valid"]:
                state.update(a["grind"], a["ey"], a["ts"])
            if b is None or b["ts"] - a["ts"] > MAX_DAYS_BETWEEN * 86400 or not (a["valid"] and b["valid"]):
                continue
            if start_ts is not None and a["ts"] < start_ts:
                continue
            if end_ts is not None and a["ts"] >= end_ts:
                continue
            state.drift(b["ts"])
            adv = ey_advice(state, a["grind"], params)
            records.append({
                "a": a, "b": b,
                "user": label(b["grind"] - a["grind"]),
                "model": adv["direction"] if adv else machine_advice(a, params),
                "model_source": "ey" if adv else "machine",
                "model_steps": adv["steps"] if adv else None,
                "model_z": adv["z"] if adv else None,
                "machine": machine_advice(a, params),
                "skin": current_skin_advice(a),
                "threshold": threshold_advice(a),
                "pred_next_ey": state.predict(b["grind"]) if state.n else None,
                "pred_prev_ey": pre,
                "pred_prev_sd": pre_sd,
                "improved": (abs(b["ey"] - EY_MID) < abs(a["ey"] - EY_MID) - 0.2)
                if a["ey"] is not None and b["ey"] is not None else None,
                "worse": (abs(b["ey"] - EY_MID) > abs(a["ey"] - EY_MID) + 0.2)
                if a["ey"] is not None and b["ey"] is not None else None,
                "d_dev": (abs(b["ey"] - EY_MID) - abs(a["ey"] - EY_MID))
                if a["ey"] is not None and b["ey"] is not None else None,
                "steps_user": round((b["grind"] - a["grind"]) / STEP),
            })
    return records


def prediction_error(records):
    errs = {"model": [], "last_ey": [], "bean_mean_no_grind": []}
    for rec in records:
        b = rec["b"]
        if b["ey"] is None or rec["pred_next_ey"] is None:
            continue
        errs["model"].append(abs(rec["pred_next_ey"] - b["ey"]))
        if rec["a"]["ey"] is not None:
            errs["last_ey"].append(abs(rec["a"]["ey"] - b["ey"]))
    return {k: (mean(v), len(v)) for k, v in errs.items() if v}


def bean_mean_error(rows, start_ts, end_ts):
    errs = []
    for members in groups_of([r for r in rows if r["matched"] and r["grind"] is not None]).values():
        members.sort(key=lambda r: r["ts"])
        seen = []
        for r in members:
            if start_ts <= r["ts"] < end_ts and r["ey"] is not None and seen and r["valid"]:
                errs.append(abs(mean(seen) - r["ey"]))
            if r["ey"] is not None and r["valid"]:
                seen.append(r["ey"])
    return mean(errs), len(errs)


def one_step_errors(rows, params):
    errs = []
    for rec in simulate(rows, params):
        b = rec["b"]
        if b["ey"] is not None and rec["pred_next_ey"] is not None:
            errs.append(rec["pred_next_ey"] - b["ey"])
    return errs


def first_eys(rows):
    out = []
    for members in groups_of([r for r in rows if r["matched"] and r["grind"] is not None]).values():
        members.sort(key=lambda r: r["ts"])
        first_ey = next((m["ey"] for m in members if m["ey"] is not None and m["valid"]), None)
        if first_ey is not None:
            out.append(first_ey)
    return out


BETAS = [x / 10 for x in range(-15, 1)]


def fit(rows, train_end):
    train = [r for r in rows if r["ts"] < train_end]
    firsts = first_eys(train)
    noise, n_noise = same_grind_noise(train, "ey")
    base = {
        "prior_mean": median(firsts),
        "prior_sd": sd(firsts),
        "noise_sd": noise,
        "deadband": 0.5,
        "min_z": 1.0,
        "drift_per_day": 0.0,
        "ey_per_unit": -0.5,
        "machine": {"w100_low_g": 60, "t295_fast_s": 210},
    }
    grid = []
    for beta in BETAS:
        for drift in (0.0, 0.01, 0.02, 0.05):
            for prior_sd in (1.0, 1.2, 1.4):
                for noise_sd in (0.6, 0.75, 0.9):
                    p = dict(base, ey_per_unit=beta, drift_per_day=drift, prior_sd=prior_sd, noise_sd=noise_sd)
                    errs = one_step_errors(train, p)
                    if errs:
                        grid.append((mean([e * e for e in errs]), mean([abs(e) for e in errs]), beta, drift,
                                     prior_sd, noise_sd, len(errs)))
    grid.sort()
    best = grid[0]
    params = dict(base, ey_per_unit=best[2], drift_per_day=best[3], prior_sd=best[4], noise_sd=best[5])
    return params, grid, len(firsts), n_noise


def beta_profile(grid):
    best = {}
    for g in grid:
        if g[2] not in best or g[0] < best[g[2]][0]:
            best[g[2]] = g
    return [best[b] for b in sorted(best)]


def beta_bootstrap(rows, params, n_boot=100, seed=7):
    import random

    rng = random.Random(seed)
    groups = list(groups_of([r for r in rows if r["matched"] and r["grind"] is not None]).values())
    picks = []
    for _ in range(n_boot):
        sample = []
        for k, members in enumerate(rng.choice(groups) for _ in groups):
            for m in members:
                c = dict(m)
                c["group"] = f"{m['group']}#{k}"
                sample.append(c)
        best = min(BETAS, key=lambda b: mean([e * e for e in one_step_errors(sample, dict(params, ey_per_unit=b))] or [1e9]))
        picks.append(best)
    picks.sort()
    return picks[int(0.025 * n_boot)], median(picks), picks[int(0.975 * n_boot) - 1]


def agreement(records, key, subset=None):
    recs = [r for r in records if (subset is None or subset(r)) and r[key] is not None]
    if not recs:
        return None, 0
    return sum(r[key] == r["user"] for r in recs) / len(recs), len(recs)


def followed_effect(records, key):
    out = {}
    for name, pred in (("agree", lambda r: r[key] == r["user"]), ("disagree", lambda r: r[key] != r["user"])):
        sub = [r["d_dev"] for r in records if r["d_dev"] is not None and r[key] is not None and pred(r)]
        out[name] = (mean(sub), len(sub))
    return out


def report_backtest(name, records):
    say(f"### {name}: {len(records)} transitions")
    rows = []
    for key in ("model", "skin", "threshold", "machine"):
        acc_all, n_all = agreement(records, key)
        acc_imp, n_imp = agreement(records, key, lambda r: r["improved"])
        acc_changed, n_changed = agreement(records, key, lambda r: r["user"] != "same")
        eff = followed_effect(records, key)
        rows.append([key, acc_all, n_all, acc_changed, n_changed, acc_imp, n_imp, eff["agree"][0], eff["agree"][1],
                     eff["disagree"][0], eff["disagree"][1]])
    keep_all = sum(r["user"] == "same" for r in records) / len(records) if records else None
    rows.append(["always 'same'", keep_all, len(records), 0.0, sum(r["user"] != "same" for r in records), None, None,
                 None, None, None, None])
    say("| rule | agrees with user | n | agrees when user changed | n | agrees when next EY improved | n | "
        "mean d|EY-22.5| when user agreed | n | when user disagreed | n |")
    say("|" + "---|" * 11)
    for row in rows:
        say("| " + " | ".join(fmt(v) if not isinstance(v, str) else v for v in row) + " |")
    say()
    conf = collections.Counter((r["model"], r["user"]) for r in records)
    say("Model direction (rows) vs user's next change (columns):")
    say("| model \\ user | finer | same | coarser |")
    say("|---|---|---|---|")
    for m in ("finer", "same", "coarser"):
        say(f"| {m} | {conf[(m, 'finer')]} | {conf[(m, 'same')]} | {conf[(m, 'coarser')]} |")
    say()
    say("Next-brew change in |EY - 22.5| (negative = closer), by model advice and what the user did:")
    say("| model said | user did | n | mean change | mean previous EY |")
    say("|---|---|---|---|---|")
    for m_name, m_pred in (("same", lambda r: r["model"] == "same"), ("change", lambda r: r["model"] != "same")):
        for u_name, u_pred in (("same", lambda r: r["user"] == "same"),
                               ("as model" if m_name == "change" else "changed", lambda r: r["user"] == r["model"] if m_name == "change" else r["user"] != "same"),
                               ("other", lambda r: m_name == "change" and r["user"] != r["model"] and r["user"] != "same")):
            sub = [r for r in records if m_pred(r) and u_pred(r) and r["d_dev"] is not None]
            if sub:
                say(f"| {m_name} | {u_name} | {len(sub)} | {fmt(mean([r['d_dev'] for r in sub]))} | {fmt(mean([r['a']['ey'] for r in sub]))} |")
    say()
    srcs = collections.Counter(r["model_source"] for r in records)
    say(f"Model source: {dict(srcs)}")
    ey_recs = [r for r in records if r["model_source"] == "ey" and r["model"] != "same" and r["user"] != "same"
               and r["user"] == r["model"]]
    if ey_recs:
        say(f"When both changed in the same direction: model steps median {median([abs(r['model_steps']) for r in ey_recs])}, "
            f"user steps median {median([abs(r['steps_user']) for r in ey_recs])} (n={len(ey_recs)})")
    for lo, hi in ((0, 1), (1, 2), (2, 99)):
        sub = [r for r in records if r["model_source"] == "ey" and r["model_z"] is not None and lo <= r["model_z"] < hi]
        acc, n = agreement(sub, "model")
        say(f"Model z {lo}-{hi}: agreement {fmt(acc)} (n={n})")
    say()


def calibration(records):
    say("Calibration of predicted EY for the next brew (model, held-out period):")
    pts = [(r["pred_next_ey"], r["b"]["ey"]) for r in records if r["pred_next_ey"] is not None and r["b"]["ey"] is not None]
    say("| predicted EY | n | mean actual |")
    say("|---|---|---|")
    for lo, hi in ((0, 21.5), (21.5, 22), (22, 22.5), (22.5, 23), (23, 23.5), (23.5, 99)):
        sub = [a for p, a in pts if lo <= p < hi]
        if sub:
            say(f"| {lo}-{hi} | {len(sub)} | {fmt(mean(sub))} |")
    say()


def machine_vs_ey(rows, params):
    say("Machine-only fallback against the EY-implied direction (all valid matched brews with EY):")
    sub = [r for r in rows if r["valid"] and r["matched"] and r["ey"] is not None]
    conf = collections.Counter((machine_advice(r, params), threshold_advice(r)) for r in sub)
    say("| machine \\ EY says | finer | same | coarser |")
    say("|---|---|---|---|")
    for m in ("finer", "same", "coarser"):
        say(f"| {m} | {conf[(m, 'finer')]} | {conf[(m, 'same')]} | {conf[(m, 'coarser')]} |")
    for m in ("finer", "coarser"):
        tot = sum(conf[(m, e)] for e in ("finer", "same", "coarser"))
        if tot:
            say(f"Precision when machine says {m}: {fmt(conf[(m, m)] / tot)} (n={tot}); "
                f"opposite: {fmt(conf[(m, 'coarser' if m == 'finer' else 'finer')] / tot)}")
    say()


def machine_flags(rows):
    say("Single machine flags against the brew's own EY (valid matched brews with EY):")
    sub = [r for r in rows if r["valid"] and r["matched"] and r["ey"] is not None]
    base_hi = sum(r["ey"] > EY_TARGET[1] for r in sub) / len(sub)
    base_lo = sum(r["ey"] < EY_TARGET[0] for r in sub) / len(sub)
    say(f"Base rates: EY > 23 {fmt(base_hi)}, EY < 22 {fmt(base_lo)} (n={len(sub)})")
    say("| flag | n | EY > 23 | EY < 22 | median EY |")
    say("|---|---|---|---|---|")
    for name, pred in (
        ("g at 100 s < 60", lambda r: r["w_t100"] is not None and r["w_t100"] < 60),
        ("g at 100 s < 70", lambda r: r["w_t100"] is not None and r["w_t100"] < 70),
        ("g at 100 s > 110", lambda r: r["w_t100"] is not None and r["w_t100"] > 110),
        ("first drip >= 16 s", lambda r: r["first_drip_s"] is not None and r["first_drip_s"] >= 16),
        ("first drip < 7 s", lambda r: r["first_drip_s"] is not None and r["first_drip_s"] < 7),
        ("t295 > 280 s", lambda r: r["t_stop"] is not None and r["t_stop"] > 280),
        ("ended on time", lambda r: r["stop_kind"] == "time"),
        ("t295 < 210 s", lambda r: r["t_stop"] is not None and r["t_stop"] < 210),
        ("t295 < 225 s", lambda r: r["t_stop"] is not None and r["t_stop"] < 225),
    ):
        f = [r for r in sub if pred(r)]
        if f:
            say(f"| {name} | {len(f)} | {fmt(sum(r['ey'] > EY_TARGET[1] for r in f) / len(f))} | "
                f"{fmt(sum(r['ey'] < EY_TARGET[0] for r in f) / len(f))} | {fmt(median([r['ey'] for r in f]))} |")
    say()


def machine_regression(rows):
    say("Can machine signals predict EY within bean? Multiple regression on group-centred values:")
    keys = ["t_stop", "w_t100", "first_drip_s", "drain_wet3", "peak_pressure"]
    sub = [r for r in rows if r["valid"] and r["matched"] and r["ey"] is not None and all(r[k] is not None for k in keys)]
    groups = groups_of(sub)
    xs, ys = [], []
    for members in groups.values():
        if len(members) < 3:
            continue
        mu = {k: mean([m[k] for m in members]) for k in keys + ["ey"]}
        for m in members:
            xs.append([m[k] - mu[k] for k in keys])
            ys.append(m["ey"] - mu["ey"])
    beta, se = ols_multi(xs, ys)
    pred = [sum(b * x for b, x in zip(beta, row)) for row in xs]
    ss_res = sum((y - p) ** 2 for y, p in zip(ys, pred))
    ss_tot = sum(y * y for y in ys)
    say(f"n={len(ys)}, within-bean R^2 = {fmt(1 - ss_res / ss_tot, 3)}; coefficients: " +
        ", ".join(f"{k} {fmt(b, 4)} (se {fmt(s, 4)})" for k, b, s in zip(keys, beta, se)))
    say()


RULE = [
    "Per bean (bean x grinder burr label) keep mean m and variance v of the EY the bean gives at its first grind g0.",
    "New bean: m = bean_prior.mean, v = bean_prior.sd^2, g0 = grind of first brew.",
    "Before using or updating: v += drift_var_per_day * days since the last update.",
    "On a brew with TDS: EY = TDS * cup g / dose g; z = EY - ey_per_unit_grind * (g - g0); "
    "k = v / (v + ey_noise_sd^2); m += k * (z - m); v *= 1 - k.",
    "Advice for the next brew at current grind g: p = m + ey_per_unit_grind * (g - g0), e = p - ey_mid, s = sqrt(v).",
    "If |e| <= deadband_ey or |e| / s < confidence_z.medium: keep the grind.",
    "Else steps = clamp(round(-e / ey_per_step), -max_steps, max_steps); positive = coarser by steps * grind_step.",
    "Confidence: high if |e| / s >= confidence_z.high, medium otherwise.",
    "No EY yet for the bean: fall back to machine flags (g at 100 s < w100_low_g -> 1 step coarser, "
    "time to 295 g < t295_fast_s -> 1 step finer), shown as low confidence; slurry and taste answers may add "
    "or cancel one step, unvalidated.",
]

RECORD = {
    "brew": ["dose_g", "grind", "grinder_id", "bean_id", "cup_g (after drip)", "tds", "ey", "stars", "taste tags",
             "slurry_100s", "stop_kind", "t295_s", "w_t100_g", "first_drip_s", "advice_shown", "advice_followed"],
    "bean_state": ["m", "v", "g0", "last_update_ts", "n_updates"],
}


def start_grind(rows):
    out = {}
    for mill, sub in groups_of([r for r in rows if r["matched"] and r["grind"] is not None], "bc_mill").items():
        settled = []
        for members in groups_of(sub).values():
            members.sort(key=lambda r: r["ts"])
            if len(members) >= 3:
                settled.append(median([m["grind"] for m in members[-3:]]))
        if settled:
            out[mill] = {"median": median(settled), "p25": quantile(settled, 0.25), "p75": quantile(settled, 0.75),
                         "beans": len(settled)}
    return out


def first_change_ts(rows):
    mills = [(r["ts"], r.get("bc_mill")) for r in rows if r["matched"] and r.get("bc_mill")]
    mills.sort()
    if not mills:
        return None
    first = mills[0][1]
    return next((t for t, m in mills if m != first), None)


def main():
    data_dir = Path(sys.argv[1])
    rows = load(data_dir)
    split = (datetime.fromisoformat(sys.argv[2]).replace(tzinfo=timezone.utc).timestamp()
             if len(sys.argv) > 2 else first_change_ts(rows))
    say("# Grind model fit and back-test (generated)")
    say()
    say("## Grind effects corrected for regression to the bean mean")
    say("Consecutive same-bean pairs; change = b*grind change + c*(previous value - mean of the bean's other brews).")
    rtm = {}
    for key in ("ey", "tds", "t_stop", "w_t100", "first_drip_s", "drain_wet3"):
        res = rtm_corrected(rows, key)
        rtm[key] = res
        if res:
            say(f"- {key}: {fmt(res['per_unit'] * STEP, 3)} per 0.1 step (se {fmt(res['se'] * STEP, 3)}), "
                f"regression-to-mean coefficient {fmt(res['rtm'])} (se {fmt(res['rtm_se'])}), n={res['n']}")
    for mill, sub in sorted(groups_of([r for r in rows if r["matched"]], "bc_mill").items()):
        res = rtm_corrected(sub, "ey")
        if res:
            say(f"- ey, {mill}: {fmt(res['per_unit'] * STEP, 3)} per 0.1 step (se {fmt(res['se'] * STEP, 3)}), n={res['n']}")
    for key in ("ey", "w_t100", "t_stop"):
        res = skip_one(rows, key)
        if res:
            say(f"- skip-one check, {key}: {fmt(res['per_unit'] * STEP, 3)} per 0.1 step (se {fmt(res['se'] * STEP, 3)}), n={res['n']}")
    say()
    effect_by_size(rows)
    stratified_user_moves(rows)
    say("## Brew-to-brew noise at an unchanged grind (SD of one brew, from consecutive same-grind pairs)")
    noise = {}
    for key in ("ey", "tds", "t_stop", "w_t100", "first_drip_s", "drain_wet3", "brew_time_s"):
        val, n = same_grind_noise(rows, key)
        noise[key] = val
        say(f"- {key}: {fmt(val, 3)} (pairs {n})")
    say()
    machine_regression(rows)
    machine_flags(rows)

    params, grid, n_first, n_noise = fit(rows, split)
    say("## Fit (training period)")
    say(f"Split at {datetime.fromtimestamp(split, timezone.utc).date()}; beans with a first EY in training: {n_first}; "
        f"same-grind pairs for noise: {n_noise}")
    say("One-step-ahead EY prediction on training, best settings per beta (MSE, MAE, beta per unit, drift, prior sd, noise sd, n):")
    for g in beta_profile(grid):
        say(f"- MSE {fmt(g[0], 3)}  MAE {fmt(g[1], 3)}  beta {g[2]}  drift {g[3]}  prior_sd {g[4]}  noise_sd {g[5]}  n {g[6]}")
    lo, mid, hi = beta_bootstrap(rows, params)
    say(f"Bean-bootstrap (all periods, 100 resamples) of the best beta per unit: median {mid}, 95% interval {lo}..{hi}")
    say(f"Parameters: {json.dumps({k: (round(v, 4) if isinstance(v, float) else v) for k, v in params.items()})}")
    say()

    train_recs = simulate(rows, params, end_ts=split)
    test_recs = simulate(rows, params, start_ts=split)
    say("## Back-test")
    report_backtest("Training period (in-sample)", train_recs)
    report_backtest("Held-out period (after split)", test_recs)
    pe = prediction_error(test_recs)
    bm = bean_mean_error(rows, split, float("inf"))
    say("Held-out next-brew EY prediction, mean absolute error: " +
        ", ".join(f"{k} {fmt(v[0], 3)} (n={v[1]})" for k, v in pe.items()) +
        f", running bean mean {fmt(bm[0], 3)} (n={bm[1]})")
    say()
    calibration(test_recs)
    machine_vs_ey(rows, params)

    full_params, _, _, _ = fit(rows, float("inf"))
    sens = {k: (rtm[k]["per_unit"] * STEP if rtm.get(k) else None) for k in rtm}
    valid = [r for r in rows if r["valid"]]
    recent = [r for r in valid if r["ts"] >= split]
    model = {
        "model": "filter3-grind-v1",
        "grind_step": STEP,
        "ey_target": list(EY_TARGET),
        "ey_mid": EY_MID,
        "ey_per_unit_grind": full_params["ey_per_unit"],
        "ey_per_step": round(full_params["ey_per_unit"] * STEP, 3),
        "ey_noise_sd": round(full_params["noise_sd"], 3),
        "bean_prior": {"mean": round(full_params["prior_mean"], 2), "sd": round(full_params["prior_sd"], 2)},
        "drift_var_per_day": full_params["drift_per_day"],
        "deadband_ey": full_params["deadband"],
        "max_steps": MAX_STEPS,
        "confidence_z": {"high": 2.0, "medium": 1.0},
        "machine_fallback": full_params["machine"],
        "sensitivity_per_step_rtm_corrected": {k: (round(v, 4) if v is not None else None) for k, v in sens.items()},
        "noise_sd_same_grind": {k: (round(v, 3) if v is not None else None) for k, v in noise.items()},
        "recent_typical": {
            k: [round(quantile([r[k] for r in recent], q), 1) for q in (0.1, 0.5, 0.9)]
            for k in ("t_stop", "w_t100", "first_drip_s", "brew_time_s")
            if any(r[k] is not None for r in recent)
        },
        "backtest_heldout": {
            "split": datetime.fromtimestamp(split, timezone.utc).date().isoformat(),
            "transitions": len(test_recs),
            "agreement_model": agreement(test_recs, "model")[0],
            "agreement_current_skin": agreement(test_recs, "skin")[0],
            "agreement_model_when_user_changed": agreement(test_recs, "model", lambda r: r["user"] != "same")[0],
            "agreement_current_skin_when_user_changed": agreement(test_recs, "skin", lambda r: r["user"] != "same")[0],
            "next_ey_mae": {k: round(v[0], 3) for k, v in pe.items()},
            "running_bean_mean_mae": round(bm[0], 3) if bm[0] else None,
        },
        "fitted_brews": len(valid),
        "start_grind_settled_median": start_grind(rows),
        "rule": RULE,
        "per_brew_record": RECORD,
    }
    (data_dir / "model.json").write_text(json.dumps(model, indent=2))
    (data_dir / "model_results.md").write_text("\n".join(OUT) + "\n")
    print("\n".join(OUT))
    print(json.dumps(model, indent=2))


if __name__ == "__main__":
    main()
