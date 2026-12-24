"""What must stay true for the numbers on the dashboard to mean anything."""

import json
from datetime import date

import numpy as np
import pandas as pd
import pytest

from desk import data
from desk.checks import FROM_PRICES, NAMES, panel
from desk.config import BARS_PER_DAY, MARKETS, START_BALANCE, Costs, Limits
from desk.engine import Desk, Plan

HOURS = 24 * 420


@pytest.fixture(scope="module")
def hourly():
    """Synthetic hourly prices with trends, crashes and calm stretches."""
    rng = np.random.default_rng(7)
    ts = pd.date_range("2024-01-01", periods=HOURS, freq="h")
    frames = []
    for n, s in enumerate(MARKETS):
        drift = 0.0009 * np.sin(np.arange(HOURS) / 900 + n / 3) + 0.0002
        close = 100 * np.exp(np.cumsum(drift + rng.normal(0, 0.009, HOURS)))
        open_ = np.concatenate([[100], close[:-1]]) * (1 + rng.normal(0, 0.0005, HOURS))
        wick = np.abs(rng.normal(0, 0.004, (2, HOURS)))
        frames.append(pd.DataFrame({
            "symbol": s, "ts": ts, "open": open_, "high": np.maximum(open_, close) * (1 + wick[0]),
            "low": np.minimum(open_, close) * (1 - wick[1]), "close": close,
            "dollars": 5e6 * np.exp(rng.normal(0, 0.5, HOURS))}))
    return pd.concat(frames, ignore_index=True)


@pytest.fixture(scope="module")
def px(hourly):
    return panel(data.candles(hourly))


def run(px, stop=None, **kw):
    return Desk(Plan("test", needs=tuple(n for n in NAMES if n != "MARKET")), **kw).run(px, 1, stop or len(px))


def flat(px_like, **rows):
    """A tiny hand-made panel: every price 100 unless given."""
    n = len(next(iter(rows.values())))
    from types import SimpleNamespace
    full = lambda v: np.full((n, len(MARKETS)), v, float)
    p = SimpleNamespace(t=np.arange(n) * 4 * 3600, open=full(100), high=full(100), low=full(100),
                        close=full(100), atr=full(5), score=full(0.5), volume_x=full(1.0),
                        passed=np.ones((n, len(MARKETS), len(FROM_PRICES)), bool))
    p.close_time = lambda i: int(p.t[i]) + 4 * 3600
    for k, v in rows.items():
        getattr(p, k)[:, 0] = v
    p.mark = pd.DataFrame(p.close).ffill().to_numpy()
    return p


def only_btc(n, at):
    e = np.zeros((n, len(MARKETS)), bool)
    e[at, 0] = True
    return e


def test_buys_at_next_open_and_charges_both_sides():
    p = flat(None, open=[100, 104, 100, 110], close=[100, 104, 100, 110])
    leave = only_btc(4, 2)
    d = Desk(Plan("t"), Costs(fee=0.01, slippage=0.0)).run(p, 0, 4, only_btc(4, 0), leave)
    buy, sell = d.events
    assert (buy["kind"], buy["i"], buy["price"]) == ("BUY", 1, 104)      # not candle 0's close
    assert (sell["kind"], sell["i"], sell["price"]) == ("SELL", 3, 110)
    qty = buy["dollars"] * 0.99 / 104
    assert sell["pnl"] == pytest.approx(qty * 110 * 0.99 - buy["dollars"])
    assert d.cash == pytest.approx(START_BALANCE + sell["pnl"])


def test_stop_fills_at_the_stop_or_worse():
    # ATR 5, stop 3 ATR: bought at 100, stop 85.
    touch = flat(None, open=[100, 100, 90], low=[100, 100, 80], close=[100, 100, 88])
    gap = flat(None, open=[100, 100, 70], low=[100, 100, 65], close=[100, 100, 68])
    for p, price in ((touch, 85), (gap, 70)):
        d = Desk(Plan("t"), Costs(0, 0)).run(p, 0, 3, only_btc(3, 0))
        assert d.events[-1]["kind"] == "STOP"
        assert d.events[-1]["price"] == pytest.approx(price)


def test_first_stop_loses_about_the_planned_risk():
    p = flat(None, open=[100, 100, 90], low=[100, 100, 80], close=[100, 100, 88])
    d = Desk(Plan("t"), Costs(0, 0)).run(p, 0, 3, only_btc(3, 0))
    assert d.events[-1]["pnl"] == pytest.approx(-0.01 * START_BALANCE)


def test_never_sees_the_future(hourly, px):
    """Cut the data at any point: every reading and decision before the cut is identical."""
    whole = run(px)
    assert sum(e["kind"] == "BUY" for e in whole.events) > 20
    for cut in (1300, 1801, 2222):
        t_cut = pd.Timestamp(int(px.t[cut]), unit="s")
        short = panel(data.candles(hourly[hourly.ts < t_cut]))
        assert len(short) == cut
        for name, full in vars(px).items():           # all of it, the newest candle included
            np.testing.assert_allclose(vars(short)[name], full[:cut], rtol=1e-9, err_msg=name)
        part, same = run(short), run(px, cut)
        assert part.equity == pytest.approx(whole.equity[:len(part.equity)])
        assert part.events == [e for e in whole.events if e["i"] < cut]
        assert (part.masks, part.orders) == (same.masks, same.orders)


def test_live_account_matches_one_long_run(px):
    """Saving and reloading after every candle changes nothing."""
    whole = run(px, 1500)
    d = Desk(whole.plan)
    for i in range(1, 1500):
        d.step(i, px)
        if i % 50 == 0:
            d = Desk(whole.plan).restore(json.loads(json.dumps(d.dump())))
    assert d.events == whole.events
    assert d.equity == whole.equity


def test_books_balance_and_limits_hold(px):
    d = Desk(Plan("t", needs=tuple(n for n in NAMES if n != "MARKET")))
    lim = d.limits
    for i in range(1, len(px)):
        eq = d.step(i, px)
        assert d.cash >= -1e-9
        assert len(d.positions) <= lim.max_positions
        realized = sum(e.get("pnl", 0) for e in d.events)
        open_ = sum(p.qty * px.close[i, MARKETS.index(s)] - p.cost for s, p in d.positions.items())
        assert eq == pytest.approx(START_BALANCE + realized + open_)
    assert all(e["size"] <= lim.max_position + 1e-12 for e in d.events if e["kind"] == "BUY")


def test_loss_limits_stop_new_trades():
    n = 4
    crash = flat(None, open=[100, 100, 50, 50], low=[100, 100, 50, 50], close=[100, 100, 50, 50])
    enter = only_btc(n, 0)
    enter[2, 1] = True                                    # ETH signals right after BTC collapses
    d = Desk(Plan("t"), Costs(0, 0), Limits(risk_per_trade=0.5)).run(crash, 0, n, enter)
    assert [e["kind"] for e in d.events] == ["BUY", "STOP", "BLOCK"]
    assert d.events[-1]["check"] == "LOSS LIMIT"


def test_limits_cannot_be_edited():
    with pytest.raises(Exception):
        Desk(Plan("t")).limits.risk_per_trade = 0.5


def test_a_long_data_gap_keeps_the_last_known_value():
    gone = [100, 100, np.nan, np.nan, 100]
    p = flat(None, open=gone, high=gone, low=gone, close=gone)
    d = Desk(Plan("t"), Costs(0, 0)).run(p, 0, 5, only_btc(5, 0))
    assert [v for _, v in d.equity] == pytest.approx([START_BALANCE] * 5)
    assert "BTC" in d.positions


def test_new_year_does_not_lose_december():
    """A month's file is published days after the month ends, so its days are asked for one by one."""
    names = [j[1] for j in data._jobs(date(2027, 1, 1)) if j[0] == "BTC"]
    assert names[-31:] == [f"BTCUSDT-1h-2026-12-{d:02}.zip" for d in range(1, 32)]
    assert names[-32] == "BTCUSDT-1h-2026-11.zip"
    assert len(names) == len(set(names))


def test_a_day_counts_only_when_every_coin_has_it(hourly):
    last = hourly.ts.max().normalize()
    late = hourly[~((hourly.symbol == "LTC") & (hourly.ts >= last))]
    assert all(c.index[-1] < last for c in data.candles(late).values())


def test_archive_times_in_ms_and_us():
    row = "{},1,2,0.5,1.5,10,0,15,3,5,7,0\n"
    for ts in (1609459200000, 1609459200000000):
        assert data.parse(row.format(ts).encode())["ts"].iloc[0] == pd.Timestamp("2021-01-01")


def test_candle_with_a_hole_fails_the_data_check(hourly):
    cut = pd.Timestamp("2025-01-10 05:00")
    p = panel(data.candles(hourly[~((hourly.symbol == "ETH") & (hourly.ts == cut))]))
    i, k = p.index("2025-01-10") + 1, MARKETS.index("ETH")
    j = NAMES.index("DATA")
    assert not p.passed[i:i + BARS_PER_DAY, k, j].any()
    assert p.passed[i + BARS_PER_DAY, k, j] and p.passed[i, 0, j]


def test_weekly_trend_parts():
    from desk.trend import state
    days = pd.bdate_range("2024-01-01", periods=300)              # the last day is a Friday
    flat = pd.Series(100.0, days)
    def after(*weeks):
        c = flat.copy()
        for i, price in enumerate(weeks):                         # one price for each of the last weeks
            c.iloc[len(c) - 5 * (len(weeks) - i):] = price
        return state(c, days[-1] + pd.Timedelta(days=4))          # asked on the next Tuesday
    assert (after(101)["A"], after(101)["B"]) == (True, False)    # a little above: only A
    assert (after(104)["A"], after(104)["B"]) == (True, True)
    assert (after(104, 99.5)["A"], after(104, 99.5)["B"]) == (False, True)   # small dip: B stays in
    assert (after(104, 95)["A"], after(104, 95)["B"]) == (False, False)
    c = flat.copy(); c.iloc[-10:-5] = 104; c.iloc[-4] = 95       # out on one midweek close below the band
    assert state(c, days[-1] + pd.Timedelta(days=4))["B"] is False
    c = flat.copy(); c.iloc[-5:] = 110
    assert state(c, days[-1])["A"] is False                       # an unfinished week does not count
