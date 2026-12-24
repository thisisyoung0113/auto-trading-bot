"""Weekly trend rule: hold a 2x S&P 500 fund only while the S&P 500 is above its 200-day average.

Two equal parts, so one noisy close cannot flip everything:
  part A  in when the week's last close is above the average, out when below
  part B  in once any day closes more than 2% above, out once any day closes more than 2% below

Both are read once a week, at the last close of the week.

    python -m desk.trend FILE [YYYY-MM-DD]

FILE is a JSON answer with daily SPY bars (split-adjusted, at least two years). Only finished
weeks count, seen from the given day (default: today in New York).
"""
import json
import sys

import pandas as pd

DAYS, BAND = 200, 0.02


def closes(path, symbol="SPY"):
    for r in json.load(open(path))["data"]["results"]:
        if r["symbol"] == symbol:
            bars = [b for b in r["bars"] if not b.get("interpolated")]
            return pd.Series([float(b["close_price"]) for b in bars],
                             pd.to_datetime([b["begins_at"][:10] for b in bars])).sort_index()
    raise SystemExit(f"no {symbol} bars in {path}")


def state(close, today):
    """Parts A and B after the last week that finished before the week of `today`."""
    if len(close) < DAYS + 60:
        raise SystemExit(f"only {len(close)} daily bars: need at least {DAYS + 60}")
    average = close.rolling(DAYS).mean()
    gap = (close / average - 1).dropna()
    week = gap.index.to_period("W")
    ends = gap[~week.duplicated(keep="last")]
    ends = ends[ends.index.to_period("W") < pd.Timestamp(today).to_period("W")]
    day = ends.index[-1]
    outside = gap[:day][gap[:day].abs() > BAND]
    return {"week_end": str(day.date()), "close": round(close[day], 2), "average": round(average[day], 2),
            "gap_pct": round(ends.iloc[-1] * 100, 2), "A": bool(ends.iloc[-1] > 0),
            "B": bool(len(outside) and outside.iloc[-1] > 0)}


if __name__ == "__main__":
    day = sys.argv[2] if len(sys.argv) > 2 else pd.Timestamp.now("America/New_York").date()
    print(json.dumps(state(closes(sys.argv[1]), day)))
