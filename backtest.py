"""
backtest.py - tests the OLD EMA/RSI strategy (ema_strategy.py) on recent real BTC/USDT prices.

PAPER ONLY: it replays history with fake money. Nothing is traded.

Run it with:
    python backtest.py         # last 30 days
    python backtest.py 365     # last 365 days (any number of days)

How it works, hour by hour (the same order as main.py):
    1. If a trade is open, check whether this hour's low hit the stop loss
       or its high hit the take profit.
    2. Ask ema_strategy.get_signal() about the last 100 closing prices.
    3. BUY or SELL at this hour's closing price with PaperTrader, exactly like the live bot.

It uses get_signal() from ema_strategy.py and the SAME PaperTrader from trader.py,
so the rules, position size and fees are identical to the live bot.
Trades are saved to backtest_trades.csv (your live trades.csv is not touched).
"""

import os                                # To delete the old backtest file before starting
import sys                               # To read the number of days typed after "python backtest.py"
import time                              # To convert dates into Binance's millisecond timestamps
from datetime import datetime, timezone  # To print candle dates in a readable way

import requests                          # To download history from Binance

import data                              # We reuse its Binance addresses (main + US fallback)
from ema_strategy import get_signal      # The old EMA 9/21 + RSI strategy
from trader import PaperTrader, STARTING_BALANCE, FEE_PCT  # Our exact live paper wallet

# --- Settings ---
SYMBOL = "BTCUSDT"                       # Pair to test
INTERVAL = "1h"                          # Candle size: 1 hour
DAYS = 30                                # How many days to trade over
WINDOW = 100                             # How many closing prices the strategy sees each time (same as live)
TRADES_FILE = "backtest_trades.csv"      # Where backtest trades are written
INTERVAL_MS = {"1m": 60_000, "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000}


def download_candles():
    """Download DAYS of candles, plus WINDOW extra candles before them to warm up the indicators."""
    # How long one candle lasts, in milliseconds
    step = INTERVAL_MS[INTERVAL]
    # Now, in milliseconds (Binance's time format)
    end = int(time.time() * 1000)
    # Go back 30 days, plus enough extra candles for the strategy's first look
    start = end - DAYS * 24 * 3_600_000 - WINDOW * step
    # Which Binance address to use (may switch to Binance US below)
    base_url = data.BASE_URL
    # All candles collected so far
    candles = []
    # Binance gives at most 1000 candles per request, so ask in chunks
    while start < end:
        # Ask for up to 1000 candles starting at `start`
        params = {"symbol": SYMBOL, "interval": INTERVAL, "startTime": start, "limit": 1000}
        # Send the request
        response = requests.get(base_url + "/api/v3/klines", params=params, timeout=20)
        # Blocked country? Switch to Binance US once and try again
        if response.status_code == 451 and base_url != data.FALLBACK_URL:
            print(f"[backtest] {base_url} is blocked here (451). Using {data.FALLBACK_URL}.")
            base_url = data.FALLBACK_URL
            continue
        # Any other error: stop with a clear message
        response.raise_for_status()
        # Turn the answer into a list
        chunk = response.json()
        # Nothing more to download
        if not chunk:
            break
        # Add these candles to the pile
        candles.extend(chunk)
        # Next chunk starts right after the last candle we got
        start = chunk[-1][0] + step
    # The newest candle is still forming, so drop it if it hasn't closed yet
    if candles and candles[-1][6] > end:
        candles = candles[:-1]
    # Keep only what we need: open time, open, high, low, close
    return [
        {"time": c[0], "open": float(c[1]), "high": float(c[2]), "low": float(c[3]), "close": float(c[4])}
        for c in candles
    ]


class BacktestTrader(PaperTrader):
    """The same PaperTrader, but it stamps trades with the candle's time instead of 'now'."""

    def __init__(self, *args, **kwargs):
        # Set up exactly like the normal PaperTrader
        super().__init__(*args, **kwargs)
        # The time of the candle we're currently replaying
        self.candle_time = ""

    def _now(self):
        # Use the historical candle time in trades.csv
        return self.candle_time


def as_text(ms):
    """Turn a Binance millisecond timestamp into text like 2026-12-01 14:00."""
    # Convert milliseconds to seconds, then to a UTC date
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y-%m-%d %H:%M")


def run_backtest(candles):
    """Replay the candles through the strategy and return the trader at the end."""
    # Start fresh: delete the previous backtest's trade file
    if os.path.exists(TRADES_FILE):
        os.remove(TRADES_FILE)
    # A fresh $1000 paper wallet
    trader = BacktestTrader(trades_file=TRADES_FILE)
    # Closing prices only, for the strategy
    closes = [c["close"] for c in candles]

    # Start once we have a full window of history; every candle after that is "live" for the test
    for i in range(WINDOW, len(candles)):
        # This hour's candle
        candle = candles[i]
        # Stamp any trade with this candle's time
        trader.candle_time = as_text(candle["time"])

        # 1. Stop loss / take profit, using this hour's low and high
        exited = False
        if trader.is_holding():
            # Where our stop and target are
            stop, target = trader.position["stop_loss"], trader.position["take_profit"]
            # Price fell to the stop. If BOTH were hit in the same hour we can't know which came first,
            # so we assume the worst (the stop). If the hour opened below the stop, we get the open price.
            if candle["low"] <= stop:
                trader.sell(min(stop, candle["open"]), "STOP_LOSS (-1.5%)")
                exited = True
            # Price rose to the target (or opened above it)
            elif candle["high"] >= target:
                trader.sell(max(target, candle["open"]), "TAKE_PROFIT (+3%)")
                exited = True

        # 2. Ask the strategy, using the last 100 closes up to and including this hour
        signal = get_signal(closes[i - WINDOW + 1: i + 1])

        # 3. Act like main.py: no re-entry in the same hour we were stopped out
        if exited:
            pass
        elif signal == "BUY" and not trader.is_holding():
            trader.buy(candle["close"], "BUY signal")
        elif signal == "SELL" and trader.is_holding():
            trader.sell(candle["close"], "SELL signal")

    # If a trade is still open at the end, close it at the last price so the result is complete
    if trader.is_holding():
        trader.sell(closes[-1], "END_OF_TEST (closed at last price)")
    # Give back the finished wallet
    return trader


def print_report(trader, candles):
    """Print the results, and an honest verdict."""
    # All closed trade results, in dollars
    pnls = trader.closed_pnls
    # Number of trades
    total = len(pnls)
    # Trades that made money
    wins = [p for p in pnls if p > 0]
    # Win rate in percent (0 if no trades)
    win_rate = len(wins) / total * 100 if total else 0
    # The single worst trade (0 if none lost)
    biggest_loss = min(pnls) if pnls and min(pnls) < 0 else 0
    # Max drawdown: the biggest drop from a high point of the balance to a later low point
    balance, peak, max_drawdown = STARTING_BALANCE, STARTING_BALANCE, 0
    for pnl in pnls:
        # Balance after each trade
        balance += pnl
        # Highest balance so far
        peak = max(peak, balance)
        # How far below that high point we are, in percent; keep the worst
        max_drawdown = max(max_drawdown, (peak - balance) / peak * 100)
    # Overall profit or loss
    profit = trader.balance - STARTING_BALANCE
    # What simply buying BTC at the start and holding it would have done (with the same fees)
    first, last = candles[WINDOW]["close"], candles[-1]["close"]
    hold_balance = STARTING_BALANCE * (1 - FEE_PCT) * (last / first) * (1 - FEE_PCT)

    # The report
    print("\n" + "=" * 56)
    print(f"BACKTEST: {SYMBOL} {INTERVAL} candles, last {DAYS} days".center(56))
    print(f"{as_text(candles[WINDOW]['time'])}  ->  {as_text(candles[-1]['time'])} UTC".center(56))
    print("=" * 56)
    print(f"Starting balance:   ${STARTING_BALANCE:,.2f}")
    print(f"Final balance:      ${trader.balance:,.2f}  ({profit:+,.2f}, {profit / STARTING_BALANCE * 100:+.2f}%)")
    print(f"Total trades:       {total}")
    print(f"Win rate:           {win_rate:.1f}%  ({len(wins)} wins, {total - len(wins)} losses)")
    print(f"Biggest loss:       ${biggest_loss:,.2f}")
    print(f"Max drawdown:       -{max_drawdown:.1f}%  (worst drop from a high point)")
    print(f"BTC price:          ${first:,.2f} -> ${last:,.2f}  ({(last / first - 1) * 100:+.2f}%)")
    print(f"Buy & hold instead: ${hold_balance:,.2f}")
    print("-" * 56)

    # The honest verdict
    if total == 0:
        print("VERDICT: No trades at all. We can't judge the strategy from this period.")
    elif profit < 0:
        print(f"VERDICT: The strategy LOST ${-profit:,.2f} over these {DAYS} days.")
    else:
        print(f"VERDICT: The strategy made ${profit:,.2f} over these {DAYS} days.")
    if total and trader.balance < hold_balance:
        print("         It also did worse than simply buying and holding BTC.")
    elif total:
        print("         It did better than simply buying and holding BTC.")
    if 0 < total < 30:
        print(f"         Note: {total} trades is a small sample, so luck plays a big part.")
    print(f"Every trade is in {TRADES_FILE}")
    print("=" * 56)


# Only run when started directly: python backtest.py
if __name__ == "__main__":
    # If a number was typed after the file name (python backtest.py 365), use it as the number of days
    if len(sys.argv) > 1:
        DAYS = int(sys.argv[1])
    # Say what's happening
    print(f"Downloading {DAYS} days of {SYMBOL} {INTERVAL} candles...")
    # Get the history
    history = download_candles()
    # Show how much we got
    print(f"Got {len(history)} candles ({WINDOW} used to warm up the indicators).\n")
    # Run the strategy over it
    final_trader = run_backtest(history)
    # Show the results
    print_report(final_trader, history)
