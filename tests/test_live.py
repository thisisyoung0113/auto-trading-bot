"""The real-money tab: the page's own arithmetic (web/rule.js, run in Node) against the Python side and against sums done by hand."""
import json
import shutil
import subprocess

import numpy as np
import pandas as pd
import pytest

from desk.config import ROOT
from desk.live import parts
from desk.trend import state

node = pytest.mark.skipif(not shutil.which("node"), reason="needs Node to run the page's code")


def page(code, data):
    """Runs `code`, an expression over R (rule.js) and d (data), the way the page would."""
    script = f"import * as R from {json.dumps((ROOT / 'web' / 'rule.js').as_uri())}; import fs from 'fs'; const d = JSON.parse(fs.readFileSync(0)); console.log(JSON.stringify({code}));"
    run = subprocess.run(["node", "--input-type=module", "-e", script], input=json.dumps(data), capture_output=True, text=True)
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)


@pytest.fixture(scope="module")
def close():
    """Three years of made-up closes that cross their average often, with some holidays missing."""
    rng = np.random.default_rng(5)
    days = pd.bdate_range("2020-01-01", periods=800)
    prices = 300 * np.exp(np.cumsum(rng.normal(0, .009, 800)) - .08 * np.sin(np.arange(800) / 25))
    return pd.Series(prices, days)[rng.random(800) > .04]


@node
def test_page_and_script_read_the_rule_alike(close):
    checks = [str(d.date()) for d in close.index[280:]]
    seen = page("(r => d.checks.map(c => R.reading(d.days, r, c)))(R.read(d.close))",
                {"days": [str(d.date()) for d in close.index], "close": close.tolist(), "checks": checks})
    for day, js in zip(checks, seen):
        py = state(close[:day], day)
        assert (js["a"], js["b"], round(js["gap"] * 100, 2)) == (py["A"], py["B"], py["gap_pct"]), day
    assert len({(x["a"], x["b"]) for x in seen}) > 2                # the made-up prices do exercise the rule


def test_past_results_trade_the_same_rule(close):
    (_, a), (_, b) = parts(close)
    week = close.index.to_period("W")
    for i in range(300, len(close)):
        if week[i] == week[i - 1] != week[i - 2]:                    # a week's second session, when the check trades
            s = state(close[:i], close.index[i])
            assert (a[i], b[i]) == (s["A"], s["B"]), close.index[i]


ACCOUNT = {
    "flows": [{"t": "2030-01-07T15:00:00Z", "amount": 1000, "price": 100}], "core": "ONE",
    "orders": [{"id": "1", "symbol": "ONE", "side": "buy", "executions": [{"quantity": "5", "price": "100", "fees": "0", "timestamp": "2030-01-07T15:00:00Z"}]},
               {"id": "2", "symbol": "TWO", "side": "buy", "executions": [{"quantity": "10", "price": "25", "fees": "0", "timestamp": "2030-01-07T15:00:00Z"}]}],
    "split": {"ONE": {"2030-01-07": 101, "2030-01-08": 104}, "TWO": {"2030-01-07": 25.5, "2030-01-08": 27}},
    "prices": {"ONE": {"now": 103, "before": 104, "beforeDay": "2030-01-08"}, "TWO": {"now": 26, "before": 27, "beforeDay": "2030-01-08"}},
    "now": "2030-01-09T18:00:00Z"}
WORTH = """(trades => { const w = R.worth({ ...d, trades, all: d.all ?? d.split, now: Date.parse(d.now) });
  return { ...w, trades, worth: w.points.map(p => p.value), growth: w.points.map(p => p.desk) }; })(R.filled(d.orders, d.split))"""


@node
def test_worth_of_the_account():
    w = page(WORTH, ACCOUNT)
    assert w["worth"] == pytest.approx([1000, 1010, 1040, 1025])     # 5 and 10 shares, and 250 left in cash
    assert (w["put"], w["gain"], w["today"], w["alone"]) == pytest.approx((1000, 25, -15, 30))
    assert w["growth"] == pytest.approx([100, 101, 104, 102.5])


@node
def test_money_put_in_is_not_a_gain():
    flows = ACCOUNT["flows"] + [{"t": "2030-01-08T15:00:00Z", "amount": 500, "price": 103}]
    known = page(WORTH, {**ACCOUNT, "flows": flows})
    assert (known["put"], known["gain"], known["today"]) == pytest.approx((1500, 25, -15))
    assert known["growth"][-1] == pytest.approx(100 * 1.01 * 1.04 / 1.01 * 1525 / 1540)
    told = page(WORTH, {**ACCOUNT, "total": 1525})                   # the same money, before the page was told of it
    assert (told["moved"], told["put"], told["gain"], told["today"]) == pytest.approx((500, 1500, 25, -15))


@node
def test_dividends_and_splits():
    # TWO splits 2 for 1 after the purchase, so today's prices for the old days are halved. ONE pays 1.50 a share on Jan 9.
    split = {**ACCOUNT["split"], "TWO": {"2030-01-07": 12.75, "2030-01-08": 13.5}}
    paid = {**split, "ONE": {day: price - 1.5 for day, price in split["ONE"].items()}}
    prices = {"ONE": {**ACCOUNT["prices"]["ONE"], "before": 102.5}, "TWO": {"now": 13, "before": 13.5, "beforeDay": "2030-01-08"}}
    w = page(WORTH, {**ACCOUNT, "split": split, "all": paid, "prices": prices, "total": 1032.5})
    assert w["trades"][1]["quantity"] == 20 and w["trades"][1]["price"] == 12.5
    assert (w["moved"], w["gain"], w["today"], w["alone"]) == pytest.approx((0, 32.5, -7.5, 45))


@node
def test_a_sale_carries_its_gain():
    sale = {"id": "3", "symbol": "TWO", "side": "sell", "executions": [{"quantity": "4", "price": "27", "fees": "0.01", "timestamp": "2030-01-08T19:00:00Z"}]}
    w = page(WORTH, {**ACCOUNT, "orders": [sale, *ACCOUNT["orders"]]})   # newest first, as Robinhood lists them
    assert w["trades"][-1]["pnl"] == pytest.approx(7.99)
    assert w["gain"] == pytest.approx(15 + 6 + 7.99)
