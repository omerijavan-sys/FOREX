"""
trend_test.py - tests two slow, daily trend-following strategies on ~6 years of BTC/USDT.

PAPER ONLY: replays history with fake money. The live bot is NOT changed.

Run it with:
    python trend_test.py          # about 6 years
    python trend_test.py 1095     # any number of days

The rules were fixed BEFORE looking at results, using standard textbook settings,
and are NOT tuned afterwards (tuning on the same data would just fit the past):

S1. 200-day trend:  hold BTC while the daily close is above its 200-day average; otherwise hold cash.
                    All-in, no stop (the simplest form of the idea, NOT capped at 2% risk).
S2. 20-day breakout (the LIVE strategy, using strategy.py's own code): buy when the close breaks above the highest high of the previous 20 days.
                    Sell when the close falls below the lowest low of the previous 10 days,
                    or at a stop 2 x ATR(20) below the entry (ATR = the typical daily price range).
                    Position sized so hitting the stop loses at most 2% of the balance.

Both pay 0.1% fees on every buy and sell. They're compared with buying and holding BTC, and with cash.
"""

import contextlib   # To hide the downloader's messages
import io           # (goes with the above)
import sys          # To read the number of days typed after the file name
from datetime import datetime, timezone  # For calendar years

import backtest     # Reuses its downloader (with the Binance US fallback)
from strategy import get_signal, stop_price  # S2 is the LIVE strategy: same code as the bot

DAYS = 2190         # About 6 years
WARMUP = 200        # Days before the test starts, so the 200-day average already exists
FEE = 0.001         # 0.1% per buy and per sell
RISK = 0.02         # S2: lose at most 2% of the balance if the stop is hit
START = 1000.0      # Fake starting balance
DAY_MS = 86_400_000 # One day in milliseconds


def year_of(ms):
    """The calendar year of a Binance millisecond timestamp."""
    return datetime.fromtimestamp(ms / 1000, timezone.utc).year


def sma(values, n, i):
    """Simple average of the n values ending at position i."""
    return sum(values[i - n + 1: i + 1]) / n


def atr(candles, n, i):
    """Average True Range: the typical daily price range over the n days ending at i."""
    ranges = []
    for k in range(i - n + 1, i + 1):
        high, low, prev_close = candles[k]["high"], candles[k]["low"], candles[k - 1]["close"]
        # The true range covers gaps: the biggest of today's range and the jumps from yesterday's close
        ranges.append(max(high - low, abs(high - prev_close), abs(low - prev_close)))
    return sum(ranges) / n


def run(candles, strategy, start, end):
    """Replay days start..end-1 with a fresh $1000. Returns a dict of results."""
    closes = [c["close"] for c in candles]
    cash, qty, cost, stop = START, 0.0, 0.0, None   # Cash, BTC held, money put in, stop price
    pnls, equity, days_in = [], [], 0              # Trade results, daily account value, days holding BTC
    # Every trade, with the time the live bot would make it (used by trial_report.py)
    log = []

    def sell(price, when, reason):
        # Close the position, pay the fee, record the result
        nonlocal cash, qty, cost, stop
        cash_back = qty * price * (1 - FEE)
        pnls.append(cash_back - cost)
        log.append({"action": "SELL", "time": when, "price": price, "reason": reason, "pnl": cash_back - cost})
        cash += cash_back
        qty, cost, stop = 0.0, 0.0, None

    for i in range(start, end):
        c = candles[i]
        # A decision at the daily close happens live just after midnight UTC, when the candle has finished
        close_time = c["time"] + DAY_MS
        # 1. Stop loss during the day (S2 only); if the day opened below the stop, we get the open price
        if qty and stop and c["low"] <= stop:
            sell(min(stop, c["open"]), c["time"], "STOP_LOSS")
        # 2. Decide at the daily close
        elif strategy == "S1":
            above = closes[i] > sma(closes, 200, i)
            if above and not qty:
                # All-in buy
                cost, qty, cash = cash, cash * (1 - FEE) / closes[i], 0.0
            elif not above and qty:
                sell(closes[i], close_time, "SELL")
        elif strategy == "S2":
            # The exact live strategy code from strategy.py, on the days up to and including today
            window = candles[i - 30: i + 1]
            signal = get_signal(window, holding=bool(qty))
            if signal == "BUY":
                stop_distance = closes[i] - stop_price(window, closes[i])
                # Spend so that falling to the stop loses 2% of the balance, but never more than we have
                spend = min(cash, cash * RISK / (stop_distance / closes[i]))
                cost, qty = spend, spend * (1 - FEE) / closes[i]
                cash -= spend
                stop = closes[i] - stop_distance
                log.append({"action": "BUY", "time": close_time, "price": closes[i], "reason": "BUY"})
            elif signal == "SELL":
                sell(closes[i], close_time, "SELL")
        elif strategy == "HOLD" and i == start:
            # Buy & hold: buy on the first day, never sell until the end
            cost, qty, cash = cash, cash * (1 - FEE) / closes[i], 0.0
        # Count days in the market and record the account value at the close
        days_in += 1 if qty else 0
        equity.append(cash + qty * closes[i])

    # Sell anything still held at the end so the result is complete
    if qty:
        sell(closes[end - 1], candles[end - 1]["time"] + DAY_MS, "END")
        equity[-1] = cash

    # Max drawdown: biggest fall of the account value from a previous high
    peak, max_dd = START, 0.0
    for value in equity:
        peak = max(peak, value)
        max_dd = max(max_dd, (peak - value) / peak)

    wins = sum(1 for p in pnls if p > 0)
    return {"final": cash, "ret": (cash / START - 1) * 100, "trades": len(pnls),
            "win": wins / len(pnls) * 100 if pnls else 0, "dd": max_dd * 100,
            "in_mkt": days_in / (end - start) * 100, "log": log}


def cell(r, with_trades=True):
    """Short text for one result."""
    text = f"{r['ret']:+7.1f}%  dd -{r['dd']:4.1f}%"
    return text + (f"  {r['trades']:2d} tr" if with_trades else "")


if __name__ == "__main__":
    if len(sys.argv) > 1:
        DAYS = int(sys.argv[1])
    print(f"Downloading {DAYS} days of daily BTC/USDT candles...")
    backtest.INTERVAL, backtest.DAYS, backtest.WINDOW = "1d", DAYS, WARMUP
    with contextlib.redirect_stdout(io.StringIO()):
        candles = backtest.download_candles()
    first, last = candles[WARMUP], candles[-1]
    print(f"Testing {backtest.as_text(first['time'])[:10]} to {backtest.as_text(last['time'])[:10]} "
          f"({len(candles) - WARMUP} days). BTC ${first['close']:,.0f} -> ${last['close']:,.0f}\n")

    names = {"S1": "S1. 200-day trend (all-in)", "S2": "S2. 20-day breakout (2% risk)",
             "HOLD": "Buy & hold BTC", "CASH": "Cash (do nothing)"}

    # Whole period
    print("WHOLE PERIOD (fresh $1000)")
    print(f"{'Strategy':32} {'final':>10} {'return':>9} {'trades':>7} {'wins':>6} {'max drop':>9} {'in market':>10}")
    for key in ("S1", "S2", "HOLD"):
        r = run(candles, key, WARMUP, len(candles))
        print(f"{names[key]:32} ${r['final']:9,.2f} {r['ret']:+8.1f}% {r['trades']:7d} {r['win']:5.0f}% "
              f"{-r['dd']:8.1f}% {r['in_mkt']:9.0f}%")
    print(f"{names['CASH']:32} ${START:9,.2f} {0:+8.1f}%")

    # Calendar years, each starting fresh with $1000
    print("\nYEAR BY YEAR (fresh $1000 each year; dd = biggest drop during the year; tr = trades)")
    years = sorted({year_of(c["time"]) for c in candles[WARMUP:]})
    print(f"{'Year':6} {'BTC move':>9} | {names['S1']:30} | {names['S2']:30} | Buy & hold")
    for y in years:
        idx = [i for i in range(WARMUP, len(candles)) if year_of(candles[i]["time"]) == y]
        a, b = idx[0], idx[-1] + 1
        move = (candles[b - 1]["close"] / candles[a]["close"] - 1) * 100
        partial = " (part)" if len(idx) < 300 else ""
        print(f"{y}{partial:7} {move:+7.1f}% | {cell(run(candles, 'S1', a, b)):30} | "
              f"{cell(run(candles, 'S2', a, b)):30} | {cell(run(candles, 'HOLD', a, b), False)}")
