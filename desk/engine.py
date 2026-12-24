"""The paper account: decides at each candle's close, trades at the next open.

The same `Desk.step` runs the tests on old data and the live paper account, so a
rule cannot behave one way in testing and another way afterwards.
"""

from dataclasses import asdict, dataclass, field

import numpy as np

from .checks import FROM_PRICES, NAMES, WHY
from .config import BARS_PER_DAY, MARKETS, START_BALANCE, Costs, Limits


@dataclass(frozen=True)
class Plan:
    """When to buy and when to leave."""

    name: str
    needs: tuple = NAMES             # checks that must pass
    trigger: str = "BREAKOUT"        # the check that raises a signal
    stop_atr: float = 3.0            # stop distance, in average daily ranges
    hold_days: float | None = None   # leave after this long
    cooldown_days: float = 3.0       # after a losing exit in the same coin


@dataclass
class Position:
    symbol: str
    qty: float
    entry: float
    cost: float                      # dollars paid, costs included
    stop: float
    first_stop: float
    opened: int
    peak: float
    size: float                      # share of equity when bought


@dataclass
class Desk:
    plan: Plan
    costs: Costs = Costs()
    limits: Limits = Limits()
    cash: float = START_BALANCE
    positions: dict = field(default_factory=dict)
    orders: list = field(default_factory=list)      # decided at a close, filled at the next open
    events: list = field(default_factory=list)
    equity: list = field(default_factory=list)      # (time, equity) at each close
    peak: float = START_BALANCE
    day: int = -1
    day_start: float = START_BALANCE
    rest_until: dict = field(default_factory=dict)
    last_block: dict = field(default_factory=dict)
    fees: float = 0.0
    masks: list = field(default_factory=list)       # latest check results, one bitmask per coin

    # ---- helpers -------------------------------------------------------
    def value(self, price):
        return self.cash + sum(p.qty * price[MARKETS.index(s)] for s, p in self.positions.items())

    def log(self, i, t, kind, symbol, why, **more):
        more = {k: float(v) if isinstance(v, np.floating) else v for k, v in more.items()}
        self.events.append({"i": int(i), "t": int(t), "kind": kind, "symbol": symbol, "why": why, **more})

    # ---- fills ---------------------------------------------------------
    def _buy(self, i, t, order, price):
        s = order["symbol"]
        fill = price * (1 + self.costs.slippage)
        spend = min(order["dollars"], self.cash)
        if spend < self.limits.min_order:
            return
        fee = spend * self.costs.fee
        qty = (spend - fee) / fill
        self.cash -= spend
        self.fees += fee
        stop = fill - order["stop_gap"] if self.plan.stop_atr else 0.0
        self.positions[s] = Position(s, qty, fill, spend, stop, stop, i, fill, order["size"])
        self.log(i, t, "BUY", s, order["why"], price=fill, dollars=spend, size=order["size"],
                 stop=stop, fee=fee)

    def _sell(self, i, t, s, price, why, kind):
        p = self.positions.pop(s)
        fill = price * (1 - self.costs.slippage)
        gross = p.qty * fill
        fee = gross * self.costs.fee
        self.cash += gross - fee
        self.fees += fee
        pnl = gross - fee - p.cost
        if pnl < 0:
            self.rest_until[s] = i + int(self.plan.cooldown_days * BARS_PER_DAY)
        self.log(i, t, kind, s, why, price=fill, pnl=pnl, ret=pnl / p.cost, fee=fee, entry=p.entry,
                 opened=p.opened)

    # ---- one candle ----------------------------------------------------
    def step(self, i, px, enter=None, leave=None):
        """Process closed candle `i` of panel `px`.

        `enter` and `leave` are optional per-coin signals, used by the research
        hypotheses that do not start from one of the twelve checks.
        """
        t_open, t_close = px.t[i], px.close_time(i)
        o, h, l, c = px.open[i], px.high[i], px.low[i], px.close[i]

        # 1. Orders decided at the previous close fill at this open.
        orders, self.orders = self.orders, []
        for order in orders:
            k = MARKETS.index(order["symbol"])
            if np.isnan(o[k]):
                continue
            if order["side"] == "sell" and order["symbol"] in self.positions:
                self._sell(i, t_open, order["symbol"], o[k], order["why"], "SELL")
            elif order["side"] == "buy":
                self._buy(i, t_open, order, o[k])

        # 2. Stops can be hit at any moment inside the candle.
        for s, p in list(self.positions.items()):
            k = MARKETS.index(s)
            if not np.isnan(l[k]) and l[k] <= p.stop:
                first = p.stop == p.first_stop
                self._sell(i, t_close, s, min(p.stop, o[k]),
                           "first stop hit" if first else "trailing stop hit",
                           "STOP" if first else "SELL")

        # 3. Value the account at the close.
        eq = self.value(px.mark[i])
        self.peak = max(self.peak, eq)
        day = int(t_open // 86400)
        if day != self.day:
            self.day, self.day_start = day, self.equity[-1][1] if self.equity else eq
        self.equity.append((int(t_close), float(eq)))

        # 4. Raise trailing stops. They only ever move up.
        for s, p in self.positions.items():
            k = MARKETS.index(s)
            if not np.isnan(c[k]):
                p.peak = max(p.peak, c[k])
                if self.plan.stop_atr:
                    p.stop = max(p.stop, p.peak - self.plan.stop_atr * px.atr[i, k])
            aged = self.plan.hold_days and i - p.opened + 1 >= self.plan.hold_days * BARS_PER_DAY
            if aged or (leave is not None and leave[k]):
                self.orders.append({"side": "sell", "symbol": s,
                                    "why": "holding time is up" if aged else "exit rule"})

        # 5. Run the checks on every coin, strongest first, and queue what passes all of them.
        lim = self.limits
        locked = eq <= self.day_start * (1 - lim.daily_loss) or eq <= self.peak * (1 - lim.max_drawdown)
        invested = eq - self.cash
        room = lim.max_positions - len(self.positions)
        masks, fired = [0] * len(MARKETS), set()
        for k in np.argsort(-np.nan_to_num(px.score[i], nan=-1)):
            s, held = MARKETS[k], MARKETS[k] in self.positions
            gap = (self.plan.stop_atr or 3.0) * px.atr[i, k]          # room given to the stop
            size = min(lim.max_position, lim.risk_per_trade * c[k] / gap) if gap > 0 else 0.0
            ok = dict(zip(FROM_PRICES, px.passed[i, k]))
            ok["COST"] = gap / c[k] >= 3 * 2 * (self.costs.fee + self.costs.slippage)
            ok["EXPOSURE"] = held or (room > 0 and size * eq >= lim.min_order
                                      and invested + size * eq <= lim.max_exposure * eq)
            ok["LOSS LIMIT"] = not locked and i >= self.rest_until.get(s, -1)
            masks[k] = sum(1 << j for j, n in enumerate(NAMES) if ok[n])
            if held or not (ok[self.plan.trigger] if enter is None else enter[k]):
                continue
            fired.add(s)
            bad = [n for n in self.plan.needs if not ok[n]]
            if bad:
                if self.last_block.get(s) != bad[0]:
                    self.log(i, t_close, "BLOCK", s, WHY[bad[0]], check=bad[0])
                self.last_block[s] = bad[0]
                continue
            self.orders.append({
                "side": "buy", "symbol": s, "dollars": float(size * eq), "size": float(size),
                "stop_gap": float(gap), "why": f"new 20-day high, volume {px.volume_x[i, k]:.1f}× normal"})
            room -= 1
            invested += size * eq
        self.last_block = {s: v for s, v in self.last_block.items() if s in fired}
        self.masks = masks
        return eq

    def run(self, px, start, stop, enter=None, leave=None):
        for i in range(start, stop):
            self.step(i, px, None if enter is None else enter[i], None if leave is None else leave[i])
        return self

    def snapshot(self):
        """What the dashboard shows for this candle besides the event list."""
        return {"masks": self.masks, "stops": {s: p.stop for s, p in self.positions.items()}}

    # ---- saving the live account ---------------------------------------
    def dump(self):
        d = {k: v for k, v in self.__dict__.items() if k not in ("plan", "costs", "limits")}
        d["positions"] = {s: asdict(p) for s, p in self.positions.items()}
        return d

    def restore(self, d):
        self.__dict__.update(d)
        self.positions = {s: Position(**p) for s, p in d["positions"].items()}
        self.equity = [tuple(e) for e in d["equity"]]
        return self
