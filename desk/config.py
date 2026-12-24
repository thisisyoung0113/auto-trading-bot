"""Every number the desk runs on. Nothing else in the code may change these."""

from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "data" / "market.duckdb"
JOURNAL = ROOT / "journal"

# Nine large coins that Robinhood lists for US customers.
MARKETS = ("BTC", "ETH", "SOL", "XRP", "DOGE", "ADA", "LINK", "AVAX", "LTC")

BAR_HOURS = 4            # the desk decides once per closed 4-hour candle
BARS_PER_DAY = 24 // BAR_HOURS
BARS_PER_YEAR = 365 * BARS_PER_DAY

# History is split once. Rules are chosen on RESEARCH; HOLDOUT only grades them.
RESEARCH = ("2021-01-01", "2025-01-01")
HOLDOUT = ("2025-01-01", "2026-12-24")


@dataclass(frozen=True)
class Costs:
    """Charged on every buy and every sell.

    Robinhood's default crypto routing reportedly keeps about $0.95 of each
    $100 traded, so a round trip costs about 2% with slippage.
    """

    fee: float = 0.0095
    slippage: float = 0.0005


@dataclass(frozen=True)
class Limits:
    """Hard risk limits. Frozen: the strategy can read them, never edit them."""

    risk_per_trade: float = 0.01     # equity lost if the first stop is hit
    max_position: float = 0.25       # of equity, per coin
    max_positions: int = 5
    max_exposure: float = 1.00       # no borrowing
    daily_loss: float = 0.03         # stop opening trades for the rest of the day
    max_drawdown: float = 0.25       # stop opening trades until a person resets it
    min_order: float = 1.00          # dollars


START_BALANCE = 1_000.00

# The forward paper account opened at this moment, after the rules were frozen.
PAPER_START = "2026-12-24"
