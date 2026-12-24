"""Market data: real hourly candles from Binance's public archive, kept in DuckDB.

The archive (https://data.binance.vision) needs no account or key. Its files sit
in a public S3 bucket, which is read directly. Each file is checked against the
SHA-256 that Binance publishes next to it.
"""

import hashlib
import io
import time
import urllib.error
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

import duckdb
import pandas as pd

from .config import BAR_HOURS, DB, MARKETS

ARCHIVE = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/spot"
FIRST_DAY = date(2020, 6, 1)   # leaves room for the slowest average before 2021


def connect(read_only=False):
    DB.parent.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(DB), read_only=read_only)
    if not read_only:
        con.execute("""
            CREATE TABLE IF NOT EXISTS bars (
                symbol VARCHAR, ts TIMESTAMP,
                open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE,
                dollars DOUBLE,                -- value traded in the hour
                PRIMARY KEY (symbol, ts))""")
        con.execute("CREATE TABLE IF NOT EXISTS files (name VARCHAR PRIMARY KEY)")
    return con


def _get(url, tries=4):
    for n in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None            # not published (yet), or not listed then
            if n == tries - 1:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if n == tries - 1:
                raise
        time.sleep(2 ** n)


def parse(raw_csv):
    """One archive CSV -> tidy hourly bars. Newer files use microseconds."""
    df = pd.read_csv(io.BytesIO(raw_csv), header=None, usecols=[0, 1, 2, 3, 4, 7])
    if isinstance(df.iloc[0, 0], str):        # a few files carry a header row
        df = df.iloc[1:].astype(float)
    df.columns = ["ts", "open", "high", "low", "close", "dollars"]
    unit = "us" if df["ts"].iloc[0] > 1e14 else "ms"
    df["ts"] = pd.to_datetime(df["ts"].astype("int64"), unit=unit)
    return df


def _load(job):
    symbol, name, url = job
    blob = _get(url)
    if blob is None:
        return symbol, name, None
    want = _get(url + ".CHECKSUM")
    if want and hashlib.sha256(blob).hexdigest() != want.decode().split()[0]:
        raise ValueError(f"checksum mismatch: {name}")
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        return symbol, name, parse(z.read(z.namelist()[0]))


def _jobs(today):
    """Older months as monthly files; this month and the last one as daily files,
    because a month's file only appears about a week after the month has ended."""
    recent = (today.replace(day=1) - timedelta(days=1)).replace(day=1)
    for s in MARKETS:
        d = FIRST_DAY
        while d < recent:
            n = f"{s}USDT-1h-{d:%Y-%m}.zip"
            yield s, n, f"{ARCHIVE}/monthly/klines/{s}USDT/1h/{n}"
            d = (d.replace(day=28) + timedelta(days=4)).replace(day=1)
        while d < today:
            n = f"{s}USDT-1h-{d:%Y-%m-%d}.zip"
            yield s, n, f"{ARCHIVE}/daily/klines/{s}USDT/1h/{n}"
            d += timedelta(days=1)


def fetch(log=print):
    """Download whatever is missing. Safe to run again at any time."""
    con = connect()
    have = {r[0] for r in con.execute("SELECT name FROM files").fetchall()}
    today = datetime.now(timezone.utc).date()
    jobs = [j for j in _jobs(today) if j[1] not in have]
    added = 0
    with ThreadPoolExecutor(16) as pool:
        for symbol, name, df in pool.map(_load, jobs):
            if df is None:
                continue
            df.insert(0, "symbol", symbol)
            con.execute("INSERT OR REPLACE INTO bars SELECT * FROM df")
            con.execute("INSERT INTO files VALUES (?)", [name])
            added += len(df)
    log(f"{added:,} hourly candles added from {len(jobs):,} archive files")
    con.close()
    return added


def hourly(con=None):
    own = con is None
    con = con or connect(read_only=True)
    df = con.execute("SELECT * FROM bars ORDER BY symbol, ts").df()
    if own:
        con.close()
    return df


def candles(df, hours=BAR_HOURS):
    """Hourly bars -> {symbol: 4-hour candles}, stamped with their OPEN time.

    `hours_seen` counts the hourly bars inside each candle, so the data check
    can refuse a candle that has holes in it. `up_dollars` is the value traded
    in rising hours.
    """
    out = {}
    df = df[df["ts"] <= df.groupby("symbol")["ts"].max().min()]     # wait for all nine coins
    df = df.assign(up=df["dollars"].where(df["close"] >= df["open"], 0.0))
    for s, g in df.groupby("symbol"):
        r = g.set_index("ts").resample(f"{hours}h", origin="epoch")
        c = pd.DataFrame({
            "open": r["open"].first(), "high": r["high"].max(),
            "low": r["low"].min(), "close": r["close"].last(),
            "dollars": r["dollars"].sum(), "up_dollars": r["up"].sum(),
            "hours_seen": r["close"].count(),
        })
        out[s] = c
    return out
