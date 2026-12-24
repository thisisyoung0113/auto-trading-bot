"""Write what the dashboard shows. The page draws these files and invents nothing."""

import json

import numpy as np

from .checks import CHECKS, panel
from .config import BAR_HOURS, HOLDOUT, MARKETS, PAPER_START, RESEARCH, ROOT, START_BALANCE, Limits
from .engine import Desk
from .paper import PLAN, advance
from .research import LOG, daily, hold, luck, measure

OUT = ROOT / "web" / "data"
LEAD = 130        # candles before the first decision, so charts and averages start full


def short(x, digits=5):
    return None if np.isnan(x) else float(f"{x:.{digits}g}")


def candles_file(px, first):
    rows = []
    for k, s in enumerate(MARKETS):
        col = lambda a, d=5: [short(x, d) for x in a[first:, k]]
        rows.append(json.dumps({
            "symbol": s, "t0": int(px.t[first]), "step": BAR_HOURS * 3600,
            "o": col(px.open), "h": col(px.high), "l": col(px.low), "c": col(px.close),
            "v": col(px.dollars / 1e6, 3), "change": [short(x, 3) for x in px.change[first:, k]],
            "volume": col(px.volume_x, 3), "buyers": col(px.buyers, 2), "score": col(px.score, 2),
        }, separators=(",", ":")))
    (OUT / "candles.json").write_text("[\n" + ",\n".join(rows) + "\n]\n")


def stop_runs(history, symbol, start):
    """The stop of every candle a position was open: [[first candle, [stop, ...]], ...]."""
    runs = []
    for i, h in enumerate(history, start):
        if symbol in h["stops"]:
            if not runs or runs[-1][0] + len(runs[-1][1]) != i:
                runs.append([i, []])
            runs[-1][1].append(short(h["stops"][symbol]))
    return runs


def account_file(name, desk, history, px, first, start):
    """One account. Candle numbers are counted from the start of candles.json."""
    shown = ("t", "kind", "symbol", "why", "price", "size", "pnl", "fee")
    events = [{"i": e["i"] - first, **{k: round(e[k], 6) if isinstance(e[k], float) else e[k]
                                       for k in shown if k in e}} for e in desk.events]
    parts = {
        "start_balance": START_BALANCE, "start": start - first, "max_positions": Limits().max_positions,
        "checks": [{"name": n, "group": g, "why": w} for n, g, w in CHECKS],
        "equity": [round(v, 2) for _, v in desk.equity],
        "hold_btc": [round(v, 1) for _, v in hold(px, start, start + len(desk.equity), ("BTC",))],
        "masks": {s: [h["masks"][k] for h in history] for k, s in enumerate(MARKETS)},
        "stops": {s: stop_runs(history, s, start - first) for s in MARKETS},
        "events": events}
    text = [f"{json.dumps(k)}:{json.dumps(v, separators=(',', ':'), allow_nan=False)}" for k, v in parts.items()]
    (OUT / f"{name}.json").write_text("{\n" + ",\n".join(text) + "\n}\n")


def evidence_file(px, graded):
    """How the frozen plan did where it was chosen, and where it had never been."""
    def period(span, desk):
        a, b = px.index(span[0]), px.index(span[1])
        return {"from": span[0], "to": span[1], "desk": measure(desk.equity, desk.events, desk.fees),
                "btc": measure(hold(px, a, b, ("BTC",)))}
    chosen = Desk(PLAN).run(px, px.index(RESEARCH[0]), px.index(RESEARCH[1]))
    log = [json.loads(x) for x in LOG.open()]
    tries = [r["result"]["sharpe"] for r in log if r["period"] == list(RESEARCH)]
    m = measure(chosen.equity)
    (OUT / "evidence.json").write_text(json.dumps({
        "research": period(RESEARCH, chosen), "holdout": period(HOLDOUT, graded),
        "experiments": len(log), "skill": luck(m["sharpe"], tries, daily(chosen.equity)),
    }, indent=1))


def build(candles, log=print):
    OUT.mkdir(parents=True, exist_ok=True)
    px = panel(candles)
    a, b = px.index(HOLDOUT[0]), px.index(HOLDOUT[1])
    first = a - LEAD
    replay, trace = Desk(PLAN), []
    for i in range(a, b):
        replay.step(i, px)
        trace.append(replay.snapshot())
    candles_file(px, first)
    account_file("replay", replay, trace, px, first, a)
    evidence_file(px, replay)
    paper, history, new = advance(px)
    account_file("paper", paper, history, px, first, px.index(PAPER_START) - 1)
    log(f"paper account: {new} new candles, balance ${paper.equity[-1][1]:,.2f}, "
        f"{len(paper.positions)} open positions")
