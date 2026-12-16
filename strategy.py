"""
strategy.py - the live strategy: 20-day breakout on daily candles.

PAPER TRADING ONLY: this file just returns a word and a stop price. It never places an order.

Why this one: the old EMA/RSI strategy (ema_strategy.py) lost money in every backtest.
This breakout made +101% over ~6 years in trend_test.py, with a worst drop of ~15%.
That's evidence, not proof, so it is being paper traded before anything else.

How to use it:
    from strategy import get_signal, stop_price
    signal = get_signal(candles, holding)   # candles = finished daily candles, oldest first,
                                            # each like {"high": ..., "low": ..., "close": ...}
    stop = stop_price(candles, entry_price)

Rules (standard textbook settings, fixed before testing, not tuned):
    BUY  -> not holding, and today's close is ABOVE the highest high of the previous 20 days
    SELL -> holding, and today's close is BELOW the lowest low of the previous 10 days
    HOLD -> anything else
    STOP -> 2 x ATR(20) below the entry (ATR = the typical daily price range over 20 days)
"""

# --- Settings ---
BREAKOUT_DAYS = 20   # Buy when price beats the highest high of this many previous days
EXIT_DAYS = 10       # Sell when price drops below the lowest low of this many previous days
ATR_DAYS = 20        # How many days to average the daily range over
ATR_MULTIPLE = 2     # The stop sits this many "typical daily ranges" below the entry

# We need the previous 20 days plus today, plus one more day for the first ATR range
MIN_CANDLES = max(BREAKOUT_DAYS, ATR_DAYS) + 2


def atr(candles, days=ATR_DAYS):
    """Average True Range: the typical daily price range over the last `days` candles."""
    # Collect one "true range" per day
    ranges = []
    # Go through the last `days` candles
    for k in range(len(candles) - days, len(candles)):
        # Today's high and low, and yesterday's close
        high, low, prev_close = candles[k]["high"], candles[k]["low"], candles[k - 1]["close"]
        # The true range also counts overnight jumps: the biggest of these three distances
        ranges.append(max(high - low, abs(high - prev_close), abs(low - prev_close)))
    # The average of those ranges
    return sum(ranges) / days


def breakout_levels(candles):
    """Return (highest high of the previous 20 days, lowest low of the previous 10 days).

    "Previous" means NOT counting the newest candle, which is the one we're judging.
    """
    # The 20 candles before the newest one
    previous_20 = candles[-1 - BREAKOUT_DAYS:-1]
    # The 10 candles before the newest one
    previous_10 = candles[-1 - EXIT_DAYS:-1]
    # The highest high and lowest low among them
    return max(c["high"] for c in previous_20), min(c["low"] for c in previous_10)


def get_signal(candles, holding):
    """Return "BUY", "SELL" or "HOLD" for the newest finished candle."""
    # Without enough history the levels aren't meaningful, so do nothing
    if len(candles) < MIN_CANDLES:
        return "HOLD"
    # The newest finished daily close
    close = candles[-1]["close"]
    # The breakout and exit levels
    high_20, low_10 = breakout_levels(candles)
    # Not holding, and price broke above the 20-day high: a new uptrend may be starting
    if not holding and close > high_20:
        return "BUY"
    # Holding, and price fell below the 10-day low: the uptrend looks over
    if holding and close < low_10:
        return "SELL"
    # Otherwise wait
    return "HOLD"


def stop_price(candles, entry_price):
    """Where to put the stop loss for a trade bought at entry_price: 2 x ATR below it."""
    return entry_price - ATR_MULTIPLE * atr(candles)
