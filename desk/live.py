"""What the dashboard's real-money tab needs and cannot read from Robinhood itself.

    python -m desk.live --core FUND --double FUND --account 1234 --check "2 14:00" \\
        --flow 2026-01-05T15:00:00Z 500 600.00 SPY.json [OLDER.json ...]

Writes web/data/live.json: the money put in (when, how much, and the core fund's price at that
moment), when the weekly check runs, daily S&P 500 closes for the 200-day average, and how the rule
would have done since 2000. No balance, position or order is in it: the page reads those live,
through the viewer's own Robinhood connector. The file stays out of Git, and without it the page
has no real-money tab.
"""
import argparse
import json

import numpy as np
import pandas as pd

from .config import ROOT
from .trend import BAND, DAYS, closes

# Rough yearly averages in percent, 1999 to 2026: three-month Treasury bills, and the S&P 500's dividends.
BILLS = [4.6, 5.8, 3.4, 1.6, 1.0, 1.4, 3.2, 4.7, 4.4, 1.4, .15, .14, .05, .09, .06, .03, .05, .32,
         .93, 1.94, 2.06, .35, .05, 2.02, 5.07, 5.0, 4.1, 3.7]
DIVIDENDS = [1.2, 1.1, 1.3, 1.6, 1.7, 1.7, 1.8, 1.8, 1.9, 2.6, 2.5, 1.9, 2.0, 2.2, 2.0, 1.9, 2.0, 2.1,
             1.9, 1.9, 1.8, 1.6, 1.3, 1.6, 1.5, 1.3, 1.2, 1.1]
YEAR = 252
SIDE_COST = 0.0005


def parts(close):
    """For each part: the reading at every day's close, and the one in force, which is a week's last reading two sessions later."""
    gap = close / close.rolling(DAYS).mean() - 1
    a = gap > 0
    b = np.sign(gap).where(gap.abs() > BAND).ffill() > 0
    last = ~close.index.to_period("W").duplicated(keep="last")
    return [(day.to_numpy(), day.astype(float).where(last).ffill().shift(2).to_numpy() > 0) for day in (a, b)]


def past(close, start="2000-07-03"):
    """What $100 became over the following year, from every day since 2000: this rule, and the S&P 500 alone.

    Half stays in an S&P 500 fund. Each part is a quarter of the account in a 2x fund while it is in,
    and cash that earns nothing while it is out.
    """
    yearly = lambda table: close.index.year.map(dict(zip(range(1999, 2027), table))) / 100 / YEAR
    index = close.pct_change() + yearly(DIVIDENDS)
    fund = (index - .0003 / YEAR).to_numpy()
    double = (2 * index - yearly(BILLS) - (.004 + .009) / YEAR).to_numpy()      # borrowing, and the 2x fund's fee
    signals = parts(close)
    day0 = np.arange(close.index.searchsorted(pd.Timestamp(start)), len(close) - YEAR)
    core, cash, alone = (np.full(len(day0), x) for x in (50.0, 50.0, 100.0))
    held = [np.zeros(len(day0)), np.zeros(len(day0))]
    rule = {"low": [], "average": [], "high": []}
    for d in range(YEAR + 1):
        now = day0 + d
        if d:
            core *= 1 + fund[now]
            alone *= 1 + fund[now]
        for h, (daily, weekly) in zip(held, signals):
            if d:
                h *= 1 + double[now]
            want = (weekly if d else daily)[now]            # the first purchase follows that day's own close
            sell, buy = ~want & (h > 0), want & (h == 0)
            cash[sell] += h[sell] * (1 - SIDE_COST)
            h[sell] = 0
            spend = np.minimum(cash, .25 * (core + cash + held[0] + held[1]))[buy]
            cash[buy] -= spend
            h[buy] = spend * (1 - SIDE_COST)
        value = core + cash + held[0] + held[1]
        for name, x in summary(value).items():
            if name in rule:
                rule[name].append(x)
    return {"from": int(start[:4]), **rule, "below": summary(value)["below"], "alone": summary(alone)}


def summary(x):
    """The 1-in-20 bad and good ends, the average, and how often less than $100 was left."""
    return {"low": round(np.quantile(x, .05), 1), "average": round(x.mean(), 1), "high": round(np.quantile(x, .95), 1),
            "below": round((x < 100).mean(), 3)}


def main():
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--core", required=True, help="the S&P 500 fund that is always held")
    p.add_argument("--double", required=True, help="the 2x fund that parts A and B hold")
    p.add_argument("--account", required=True, help="last four digits, so the page never shows another account")
    p.add_argument("--flow", required=True, nargs=3, action="append", metavar=("TIME", "DOLLARS", "PRICE"),
                   help="money put in, with the core fund's price at that moment; repeat for each deposit")
    p.add_argument("--check", required=True, help="weekday (0 is Sunday) and New York time of the weekly check")
    p.add_argument("files", nargs="+")
    o = p.parse_args()
    close = pd.concat([closes(f) for f in o.files]).sort_index()
    close = close[~close.index.duplicated(keep="last")]
    recent = close.tail(3 * YEAR)
    weekday, time = o.check.split()
    book = {"account": o.account, "core": o.core, "double": o.double, "check": {"weekday": int(weekday), "time": time},
            "flows": [{"t": t, "amount": float(dollars), "price": float(price)} for t, dollars, price in o.flow],
            "past": past(close), "spy": {"days": [str(d.date()) for d in recent.index], "close": [round(v, 2) for v in recent]}}
    out = ROOT / "web" / "data" / "live.json"
    out.write_text(json.dumps(book, separators=(",", ":"), allow_nan=False))
    ends = {k: v[-1] for k, v in book["past"].items() if isinstance(v, list)}
    print(out, out.stat().st_size, "bytes;", close.index[0].date(), "to", close.index[-1].date(), "; after a year", ends, book["past"]["below"],
          "; S&P 500 alone", book["past"]["alone"])


if __name__ == "__main__":
    main()
