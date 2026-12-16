"""
experiments.py - fairly compares variations of our strategy on the last 365 days.

PAPER ONLY: replays history with fake money. The live bot (strategy.py) is NOT changed.

Run it with:
    python experiments.py          # last 365 days
    python experiments.py 1095     # last 3 years (any number of days)

How it stays fair (avoids "fitting the past"):
    1. The year is split in two: TRAIN (older half) and TEST (newer half).
    2. Every variant is run on TRAIN, and the best one is picked using TRAIN results ONLY.
    3. That winner is then run on TEST, months it was never chosen on. That's the honest score.

Every variant uses the same PaperTrader (2% risk, -1.5% stop, +3% target, 0.1% fees)
and the same stop loss / take profit handling as backtest.py.
"""

import contextlib  # To hide the trader's per-trade printing while experiments run
import io          # (goes with the above: a place to throw away printed text)
import os          # For os.devnull: a "file" that discards everything written to it
import sys         # To read the number of days typed after "python experiments.py"

import backtest                          # Reuses its downloader and its time formatting
from ema_strategy import get_signal, ema # The old EMA/RSI strategy, and the EMA helper
from trader import PaperTrader, STARTING_BALANCE

DAYS = 365          # How much history to test
WARMUP = 300        # Candles before the test starts, so a 200-period EMA is already settled
TREND_EMA = 200     # The "long-term trend" average used by the trend filter

# Each variant: a name, candle size, whether the early SELL signal is used, and whether to require an uptrend
VARIANTS = [
    {"name": "A. Current strategy",              "interval": "1h", "early_sell": "signal", "trend": False},
    {"name": "B. Exit only at stop/target",      "interval": "1h", "early_sell": "none",   "trend": False},
    {"name": "C. Current + uptrend filter",      "interval": "1h", "early_sell": "signal", "trend": True},
    {"name": "D. Stop/target only + uptrend",    "interval": "1h", "early_sell": "none",   "trend": True},
    {"name": "E. Sell on EMA cross down only",   "interval": "1h", "early_sell": "cross",  "trend": False},
    {"name": "F. Current, 4h candles",           "interval": "4h", "early_sell": "signal", "trend": False},
    {"name": "G. Stop/target + uptrend, 4h",     "interval": "4h", "early_sell": "none",   "trend": True},
]


def crossed_down(window):
    """True if EMA 9 crossed below EMA 21 on the newest price."""
    fast, slow = ema(window, 9), ema(window, 21)
    return fast[-2] >= slow[-2] and fast[-1] < slow[-1]


def simulate(candles, variant, start, end):
    """Run one variant over candles[start:end] with a fresh $1000. Returns the finished trader."""
    closes = [c["close"] for c in candles]
    # The long-term trend line, worked out once (EMA only uses past prices, so no peeking ahead)
    trend_line = ema(closes, TREND_EMA)
    # A fresh paper wallet that writes its trade log nowhere
    trader = PaperTrader(trades_file=os.devnull)
    for i in range(start, end):
        candle = candles[i]
        # 1. Stop loss / take profit inside this candle (same as backtest.py: assume the stop if both hit)
        exited = False
        if trader.is_holding():
            stop, target = trader.position["stop_loss"], trader.position["take_profit"]
            if candle["low"] <= stop:
                trader.sell(min(stop, candle["open"]), "STOP_LOSS")
                exited = True
            elif candle["high"] >= target:
                trader.sell(max(target, candle["open"]), "TAKE_PROFIT")
                exited = True
        if exited:
            continue
        # 2. The live strategy's signal on the last 100 closes
        window = closes[i - 99: i + 1]
        signal = get_signal(window)
        # 3. BUY, optionally only when price is above its long-term trend line
        if signal == "BUY" and not trader.is_holding():
            if not variant["trend"] or closes[i] > trend_line[i]:
                trader.buy(closes[i], "BUY")
        # 4. Early exits, depending on the variant
        elif trader.is_holding():
            if variant["early_sell"] == "signal" and signal == "SELL":
                trader.sell(closes[i], "SELL")
            elif variant["early_sell"] == "cross" and crossed_down(window):
                trader.sell(closes[i], "SELL")
    # Close anything still open at the end of the period, so results are complete
    if trader.is_holding():
        trader.sell(closes[end - 1], "END")
    return trader


def summary(trader):
    """Short result text: final balance, return, trades, win rate."""
    pnls = trader.closed_pnls
    wins = sum(1 for p in pnls if p > 0)
    rate = wins / len(pnls) * 100 if pnls else 0
    pct = (trader.balance / STARTING_BALANCE - 1) * 100
    return f"${trader.balance:8.2f} {pct:+6.1f}%  {len(pnls):3d} trades  {rate:4.0f}% wins"


def load(interval):
    """Download DAYS of candles at this size, plus warm-up candles."""
    backtest.INTERVAL, backtest.DAYS, backtest.WINDOW = interval, DAYS, WARMUP
    with contextlib.redirect_stdout(io.StringIO()):
        return backtest.download_candles()


if __name__ == "__main__":
    # If a number was typed after the file name, use it as the number of days
    if len(sys.argv) > 1:
        DAYS = int(sys.argv[1])
    print(f"Downloading {DAYS} days of 1h and 4h BTC/USDT candles...")
    data = {iv: load(iv) for iv in ("1h", "4h")}

    # Split point: the middle of the tested period, by time, shared by both candle sizes
    c1 = data["1h"]
    split_time = (c1[WARMUP]["time"] + c1[-1]["time"]) // 2

    results = []
    for v in VARIANTS:
        candles = data[v["interval"]]
        # First candle of the test period, and the first candle of the second half
        first = WARMUP
        mid = next(i for i, c in enumerate(candles) if c["time"] >= split_time)
        with contextlib.redirect_stdout(io.StringIO()):
            train = simulate(candles, v, first, mid)
            test = simulate(candles, v, mid, len(candles))
        results.append((v, train, test))

    t0, t1, t2 = (backtest.as_text(x)[:10] for x in (c1[WARMUP]["time"], split_time, c1[-1]["time"]))
    print(f"\nTRAIN = {t0} to {t1}   |   TEST = {t1} to {t2}")
    for label, period in (("TRAIN", 0), ("TEST", 1)):
        bcl = data["1h"]
        a = next(i for i, c in enumerate(bcl) if c["time"] >= (c1[WARMUP]["time"] if period == 0 else split_time))
        b = (next(i for i, c in enumerate(bcl) if c["time"] >= split_time) if period == 0 else len(bcl)) - 1
        print(f"  BTC during {label}: ${bcl[a]['close']:,.0f} -> ${bcl[b]['close']:,.0f} "
              f"({(bcl[b]['close'] / bcl[a]['close'] - 1) * 100:+.1f}%)")

    print("\n" + "=" * 92)
    print(f"{'Variant':36} | {'TRAIN (older half)':38} | TEST (newer half)")
    print("=" * 92)
    for v, train, test in results:
        print(f"{v['name']:36} | {summary(train)} | {summary(test)}")
    print("=" * 92)

    # Year-by-year view: each block of 365 days on its own, with a fresh $1000
    years = DAYS // 365
    if years >= 2:
        span = (c1[-1]["time"] - c1[WARMUP]["time"]) / years
        edges = [c1[WARMUP]["time"] + int(k * span) for k in range(years)] + [c1[-1]["time"] + 1]
        print("\nYear by year (fresh $1000 each year):")
        print(f"{'':36} | " + " | ".join(f"{backtest.as_text(edges[k])[:7]} to {backtest.as_text(edges[k + 1] - 1)[:7]}" for k in range(years)))
        bcl = data["1h"]
        moves = []
        for k in range(years):
            a = next(i for i, c in enumerate(bcl) if c["time"] >= edges[k])
            b = max(i for i, c in enumerate(bcl) if c["time"] < edges[k + 1])
            moves.append(f"BTC {(bcl[b]['close'] / bcl[a]['close'] - 1) * 100:+6.1f}%".ljust(20))
        print(f"{'(BTC price move)':36} | " + " | ".join(moves))
        for v in VARIANTS:
            candles = data[v["interval"]]
            cells = []
            for k in range(years):
                a = next(i for i, c in enumerate(candles) if c["time"] >= edges[k])
                b = max(i for i, c in enumerate(candles) if c["time"] < edges[k + 1]) + 1
                with contextlib.redirect_stdout(io.StringIO()):
                    t = simulate(candles, v, a, b)
                cells.append(f"{(t.balance / STARTING_BALANCE - 1) * 100:+6.1f}% ({len(t.closed_pnls):3d} tr)".ljust(20))
            print(f"{v['name']:36} | " + " | ".join(cells))

    # Pick the winner using TRAIN results only
    best_v, best_train, best_test = max(results, key=lambda r: r[1].balance)
    print(f"\nPicked on TRAIN only: {best_v['name']}  (TRAIN {summary(best_train).strip()})")
    print(f"Its honest score on TEST: {summary(best_test).strip()}")
    print(f"Doing nothing (keeping cash): ${STARTING_BALANCE:,.2f} in both halves")
