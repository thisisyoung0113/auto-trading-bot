"""The twelve checks. Each is one plain rule; a coin is bought only if all pass.

Every reading for candle t uses candles up to and including t, never later ones.
"""

from dataclasses import dataclass

import numpy as np
import pandas as pd

from .config import BAR_HOURS, BARS_PER_DAY, MARKETS

# (key, group, what a failure means in the log)
CHECKS = (
    ("TREND",      "signal", "price is below its 20-day average"),
    ("MOMENTUM",   "signal", "price is lower than 30 days ago"),
    ("BREAKOUT",   "signal", "no new 20-day high"),
    ("VOLUME",     "signal", "volume is below normal"),
    ("LIQUIDITY",  "safety", "too little is traded each day"),
    ("VOLATILITY", "safety", "daily swings are too large"),
    ("STRETCH",    "safety", "price ran too far above its average"),
    ("MARKET",     "safety", "Bitcoin is below its 200-day average"),
    ("DATA",       "risk",   "price data has a gap"),
    ("COST",       "risk",   "swings are too small to cover trading costs"),
    ("EXPOSURE",   "risk",   "no room for another position"),
    ("LOSS LIMIT", "risk",   "loss limit or cool-down is active"),
)
NAMES = tuple(c[0] for c in CHECKS)
WHY = {c[0]: c[2] for c in CHECKS}
FROM_PRICES = NAMES[:9]             # the last three also need the account


@dataclass(frozen=True)
class Rules:
    trend_days: int = 20
    momentum_days: int = 30
    breakout_days: int = 20
    volume_min: float = 1.0          # 24h value traded / its 20-day average
    liquidity_min: float = 20e6      # dollars per day
    volatility_max: float = 0.15     # average daily range / price
    stretch_max: float = 0.40        # distance above the 20-day average
    market_days: int = 200


@dataclass
class Panel:
    """Aligned (time x coin) arrays. `t` is each candle's open time in seconds."""

    t: np.ndarray
    open: np.ndarray
    high: np.ndarray
    low: np.ndarray
    close: np.ndarray
    mark: np.ndarray         # last known close, to value positions through a data gap
    dollars: np.ndarray
    atr: np.ndarray          # average daily range, in price units
    slow: np.ndarray
    fast: np.ndarray
    change: np.ndarray       # 24h
    volume_x: np.ndarray
    buyers: np.ndarray       # share of 24h value traded in rising hours
    score: np.ndarray
    passed: np.ndarray       # (time, coin, 9) for FROM_PRICES
    momentum: np.ndarray

    def __len__(self):
        return len(self.t)

    def close_time(self, i):
        return int(self.t[i]) + BAR_HOURS * 3600

    def index(self, day):
        return int(np.searchsorted(self.t, pd.Timestamp(day).timestamp()))


def panel(candles, rules=Rules()):
    d = BARS_PER_DAY
    idx = pd.DatetimeIndex(sorted(set().union(*(c.index for c in candles.values()))))
    f = {k: pd.DataFrame({s: candles[s][k].reindex(idx) for s in MARKETS})
         for k in ("open", "high", "low", "close", "dollars", "up_dollars", "hours_seen")}
    o, h, l, c, usd = (f[k] for k in ("open", "high", "low", "close", "dollars"))

    slow = c.rolling(rules.trend_days * d).mean()
    fast = c.rolling(5 * d).mean()
    day_hi, day_lo = h.rolling(d).max(), l.rolling(d).min()
    prev = c.shift(d)
    day_range = pd.DataFrame(np.fmax(day_hi, prev) - np.fmin(day_lo, prev), idx, c.columns)
    atr = day_range.rolling(14 * d).mean()
    prior_high = h.rolling(rules.breakout_days * d).max().shift(1)
    prior_low = l.rolling(rules.breakout_days * d).min().shift(1)
    momentum = c / c.shift(rules.momentum_days * d) - 1
    usd24 = usd.rolling(d).sum()
    volume_x = usd24 / usd24.rolling(20 * d).mean()
    buyers = f["up_dollars"].rolling(d).sum() / usd24
    btc = c["BTC"]
    market = btc > btc.rolling(rules.market_days * d).mean()
    whole = (f["hours_seen"] == BAR_HOURS).rolling(d).min() == 1

    passed = np.stack([x.to_numpy(bool) for x in (
        (c > slow) & (fast > slow),
        momentum > 0,
        c > prior_high,
        volume_x >= rules.volume_min,
        usd24 >= rules.liquidity_min,
        atr / c <= rules.volatility_max,
        c / slow - 1 <= rules.stretch_max,
        pd.DataFrame({s: market for s in MARKETS}),
        whole,
    )], axis=2)

    # Score: the plain average of the five signal readings, each scaled 0..1.
    unit = lambda x: x.clip(0, 1)
    score = (unit((c - slow) / (4 * atr) + 0.5) + unit(momentum / 0.6 + 0.5)
             + unit((c - prior_low) / (prior_high - prior_low))
             + unit(volume_x / 2) + unit(buyers)) / 5

    a = lambda x: x.to_numpy(float)
    return Panel(
        t=((idx - pd.Timestamp(0)) // pd.Timedelta(seconds=1)).to_numpy(),
        open=a(o), high=a(h), low=a(l), close=a(c), mark=a(c.ffill()), dollars=a(usd), atr=a(atr),
        slow=a(slow), fast=a(fast), change=a(c / prev - 1), volume_x=a(volume_x),
        buyers=a(buyers), score=a(score), passed=passed, momentum=a(momentum))
