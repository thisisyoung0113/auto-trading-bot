"""The forward paper account. It only ever moves ahead, one closed candle at a time.

State lives in journal/paper.json, which is committed, so any machine can carry on
from where the last one stopped. No broker is connected; no order leaves this file.
"""

import json

import numpy as np

from .config import JOURNAL, PAPER_START
from .engine import Desk, Plan

STATE = JOURNAL / "paper.json"
PLAN = Plan("breakout")          # the frozen plan; see desk/research.py


def load(px):
    """Returns the account and the index of the next candle it has to process."""
    if not STATE.exists():
        # The first decision is made at the close that coincides with PAPER_START.
        return Desk(PLAN), px.index(PAPER_START) - 1
    saved = json.loads(STATE.read_text())
    if saved["first_candle"] != int(px.t[0]):
        raise SystemExit("journal/paper.json was built on a different price history")
    done = int(np.searchsorted(px.t, saved["last_candle"]))
    return Desk(PLAN).restore(saved["desk"]), done + 1


def advance(px):
    """Process every candle that closed since last time. Returns how many."""
    desk, start = load(px)
    history = json.loads(STATE.read_text())["history"] if STATE.exists() else []
    for i in range(start, len(px)):
        desk.step(i, px)
        history.append(desk.snapshot())
    if len(px) > start:
        STATE.parent.mkdir(exist_ok=True)
        STATE.write_text(json.dumps({
            "first_candle": int(px.t[0]), "last_candle": int(px.t[-1]),
            "history": history, "desk": desk.dump()}))
    return desk, history, max(0, len(px) - start)
