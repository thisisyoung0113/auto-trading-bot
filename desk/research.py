"""Test trading ideas without fooling ourselves.

1. Ideas are written down first, then tested on 2021-2024 only.
2. Every run is appended to journal/experiments.jsonl, failures included.
3. One plan is chosen on that period, frozen, and graded once on 2025-2026.

    python -m desk.research explore     test every idea on the research period
    python -m desk.research grade       grade the frozen plan on the holdout
"""

import json
import sys
from datetime import datetime, timezone
from math import e, sqrt
from statistics import NormalDist

import numpy as np

from . import data
from .checks import NAMES, Rules, panel
from .config import BARS_PER_DAY, HOLDOUT, JOURNAL, MARKETS, RESEARCH, START_BALANCE, Costs, Limits
from .engine import Desk, Plan

LOG = JOURNAL / "experiments.jsonl"
BASIC = ("LIQUIDITY", "DATA", "EXPOSURE", "LOSS LIMIT")


# ---- the five ideas ------------------------------------------------------
def at_midnight(px):
    return ((px.t // 3600 + 4) % 24 == 0)[:, None]


def breakout(px):
    """New 20-day high, confirmed by all twelve checks; leave on a trailing stop."""
    return Plan("breakout"), None, None


def rotation(px):
    """Every Monday, hold the three coins that rose most in 30 days (if rising)."""
    monday = ((px.t // 86400 + 3) % 7 == 6)[:, None] & at_midnight(px)
    m = np.where((px.momentum > 0) & (px.close > px.slow), px.momentum, -np.inf)
    top = (np.argsort(np.argsort(-m, axis=1), axis=1) < 3) & np.isfinite(m)
    return Plan("weekly rotation", needs=BASIC, stop_atr=None), top & monday, ~top & monday


def dip(px):
    """Buy a 5% drop within one 4-hour candle; sell a day later."""
    return Plan("buy the dip", needs=BASIC, stop_atr=None, hold_days=1), px.close / px.open < 0.95, None


def spike(px):
    """Buy a rising candle on 4x normal volume; sell three days later."""
    import pandas as pd
    usual = pd.DataFrame(px.dollars).rolling(20 * BARS_PER_DAY).mean().shift(1).to_numpy()
    hit = (px.dollars > 4 * usual) & (px.close > px.open)
    return Plan("volume spike", needs=BASIC, stop_atr=None, hold_days=3), hit, None


def average(px):
    """Hold each coin while it closes the day above its own 100-day average."""
    import pandas as pd
    above = px.close > pd.DataFrame(px.close).rolling(100 * BARS_PER_DAY).mean().to_numpy()
    return Plan("100-day average", needs=BASIC, stop_atr=None), above & at_midnight(px), ~above & at_midnight(px)


IDEAS = (breakout, rotation, dip, spike, average)


# ---- measuring -----------------------------------------------------------
def daily(equity):
    v = np.array([x[1] for x in equity])[BARS_PER_DAY - 1::BARS_PER_DAY]
    return np.diff(np.concatenate([[START_BALANCE], v])) / np.concatenate([[START_BALANCE], v])[:-1]


def measure(equity, events=(), fees=0.0):
    r = daily(equity)
    v = np.array([START_BALANCE] + [x[1] for x in equity])
    out = [x for x in events if "pnl" in x]
    wins = [x["pnl"] for x in out if x["pnl"] > 0]
    losses = [-x["pnl"] for x in out if x["pnl"] <= 0]
    years = len(r) / 365
    return {
        "return": v[-1] / v[0] - 1,
        "per_year": (v[-1] / v[0]) ** (1 / years) - 1,
        "worst_drop": float((v / np.maximum.accumulate(v) - 1).min()),
        "sharpe": float(r.mean() / r.std() * sqrt(365)) if r.std() > 0 else 0.0,
        "trades": len(out),
        "win_rate": len(wins) / len(out) if out else None,
        "profit_factor": sum(wins) / sum(losses) if losses and sum(losses) else None,
        "fees": fees,
    }


def hold(px, a, b, coins=MARKETS, costs=Costs()):
    """Buy equal amounts at the start, pay the same costs, do nothing after."""
    k = [MARKETS.index(c) for c in coins]
    qty = START_BALANCE / len(k) * (1 - costs.fee) / (px.open[a, k] * (1 + costs.slippage))
    close = px.close[a:b, k].copy()
    for j in range(1, len(close)):
        gap = np.isnan(close[j])
        close[j, gap] = close[j - 1, gap]
    return [(px.close_time(a + j), float(v)) for j, v in enumerate(close @ qty)]


def luck(best, sharpes, returns):
    """Deflated Sharpe ratio (Bailey & Lopez de Prado): the chance that the best
    of N tries has real skill, given how good the best of N lucky tries looks."""
    n, z = len(sharpes), NormalDist()
    per_day = np.array(sharpes) / sqrt(365)
    if n < 2:
        return None
    lucky = per_day.std(ddof=1) * ((1 - 0.5772) * z.inv_cdf(1 - 1 / n) + 0.5772 * z.inv_cdf(1 - 1 / (n * e)))
    s, r = best / sqrt(365), returns
    skew = ((r - r.mean()) ** 3).mean() / r.std() ** 3
    kurt = ((r - r.mean()) ** 4).mean() / r.std() ** 4
    return z.cdf((s - lucky) * sqrt(len(r) - 1) / sqrt(1 - skew * s + (kurt - 1) / 4 * s * s))


# ---- running -------------------------------------------------------------
def record(name, period, setting, result):
    JOURNAL.mkdir(exist_ok=True)
    n = sum(1 for _ in LOG.open()) + 1 if LOG.exists() else 1
    row = {"id": n, "at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "idea": name,
           "period": list(period), "setting": setting,
           "result": {k: round(v, 4) if isinstance(v, float) else v for k, v in result.items()}}
    with LOG.open("a") as f:
        f.write(json.dumps(row) + "\n")
    return n


def test(candles, idea, period, rules=Rules(), costs=Costs(), limits=Limits(), note="", log=True, **change):
    from dataclasses import asdict, replace
    px = panel(candles, rules)
    plan, enter, leave = idea(px)
    plan = replace(plan, **change)
    a, b = px.index(period[0]), px.index(period[1])
    desk = Desk(plan, costs, limits).run(px, a, b, enter, leave)
    m = measure(desk.equity, desk.events, desk.fees)
    default = asdict(Rules())
    setting = {"note": note, "cost_per_side": costs.fee + costs.slippage, "risk": limits.risk_per_trade,
               **{k: v for k, v in asdict(rules).items() if v != default[k]}, **change}
    if log:
        record(plan.name, period, setting, m)
    return desk, m


def show(name, m):
    f = lambda v, s: "—" if v is None else format(v, s)
    print(f"{name:<34}{f(m['return'], '+.0%'):>8}{f(m['worst_drop'], '.0%'):>8}{f(m['sharpe'], '.2f'):>8}"
          f"{m['trades']:>8}{f(m['win_rate'], '.0%'):>7}{f(m['profit_factor'], '.2f'):>7}{m['fees']:>9.0f}")


def header(title):
    print(f"\n{title}\n{'':<34}{'return':>8}{'worst':>8}{'sharpe':>8}{'trades':>8}{'wins':>7}{'PF':>7}{'costs $':>9}")


def explore():
    c = data.candles(data.hourly())
    px = panel(c)
    a, b = px.index(RESEARCH[0]), px.index(RESEARCH[1])
    header(f"Research period {RESEARCH[0]} to {RESEARCH[1]}, 1% cost on every buy and sell")
    show("hold BTC", measure(hold(px, a, b, ("BTC",))))
    show("hold all nine", measure(hold(px, a, b)))
    for idea in IDEAS:
        desk, m = test(c, idea, RESEARCH, note="explore")
        show(desk.plan.name, m)


def grade():
    looks = [r for r in map(json.loads, LOG.open()) if r["period"] == list(HOLDOUT)]
    if looks and "--again" not in sys.argv:
        print(f"Already graded on {looks[-1]['at']}. Looking again would turn the holdout into "
              "research data.\nPass --again if the plan really changed; it will be logged.")
        return show(looks[-1]["idea"], looks[-1]["result"])
    c = data.candles(data.hourly())
    px = panel(c)
    a, b = px.index(HOLDOUT[0]), px.index(HOLDOUT[1])
    desk, m = test(c, breakout, HOLDOUT, note="frozen plan, graded on the holdout")
    header(f"Holdout {HOLDOUT[0]} to {HOLDOUT[1]}, 1% cost on every buy and sell")
    show("hold BTC", measure(hold(px, a, b, ("BTC",))))
    show("hold all nine", measure(hold(px, a, b)))
    show(desk.plan.name, m)


if __name__ == "__main__":
    {"explore": explore, "grade": grade}[sys.argv[1]]()
