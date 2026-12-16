"""
ema_strategy.py - the OLD strategy: EMA 9/21 crossover + RSI 14 (retired from the live bot).

It lost money in every backtest (see backtest.py and experiments.py), so the live bot now uses
the 20-day breakout in strategy.py. Kept here so those tests can still be rerun.

PAPER TRADING ONLY: this file just returns a word. It never places an order.

How to use it:
    from ema_strategy import get_signal
    signal = get_signal(prices)   # prices = list of closing prices, oldest first

Rules:
    BUY  -> EMA 9 crosses ABOVE EMA 21 on the newest price, AND RSI is between 40 and 65
    SELL -> RSI is above 70, OR EMA 9 crosses BELOW EMA 21
    HOLD -> anything else

Note: SELL only means "get out if we are in a trade".
If we hold nothing, the paper broker simply ignores SELL.

The EMA and RSI helpers live here for now, so this file works on its own.
Later they can move to indicators.py, as PLAN.md describes.
"""

# --- Settings (these will move to config.py later) ---
EMA_FAST = 9          # Short EMA: reacts quickly to price changes
EMA_SLOW = 21         # Long EMA: reacts slowly and shows the bigger trend
RSI_PERIOD = 14       # How many price changes RSI looks back over
RSI_BUY_MIN = 40      # Don't buy if RSI is below this (momentum too weak)
RSI_BUY_MAX = 65      # Don't buy if RSI is above this (price already ran up a lot)
RSI_SELL_ABOVE = 70   # Sell if RSI goes above this (overbought)

# We need one extra price beyond the slow EMA so we can compare "before" and "now"
MIN_PRICES = EMA_SLOW + 1


def ema(prices, period):
    """Return a list of EMA values, one for each price."""
    # The smoothing factor: bigger for short periods, so a short EMA follows price more closely
    k = 2 / (period + 1)
    # Start the EMA at the very first price (there's nothing earlier to average)
    values = [prices[0]]
    # Go through every price after the first one
    for price in prices[1:]:
        # New EMA = a bit of the new price + the rest from the previous EMA
        values.append(price * k + values[-1] * (1 - k))
    # Give back the full list of EMA values
    return values


def rsi(prices, period=RSI_PERIOD):
    """Return the latest RSI (0-100) using Wilder's method."""
    # Work out how much the price moved between each pair of prices
    changes = [prices[i] - prices[i - 1] for i in range(1, len(prices))]
    # Keep only the upward moves (a down move counts as 0)
    gains = [max(change, 0) for change in changes]
    # Keep only the downward moves, as positive numbers (an up move counts as 0)
    losses = [max(-change, 0) for change in changes]

    # First average gain: a simple average of the first `period` gains
    avg_gain = sum(gains[:period]) / period
    # First average loss: a simple average of the first `period` losses
    avg_loss = sum(losses[:period]) / period

    # For every later change, smooth the averages (Wilder's smoothing)
    for i in range(period, len(changes)):
        # Keep most of the old average and blend in a little of the new gain
        avg_gain = (avg_gain * (period - 1) + gains[i]) / period
        # Same for losses
        avg_loss = (avg_loss * (period - 1) + losses[i]) / period

    # If the price didn't move at all, momentum is neutral
    if avg_gain == 0 and avg_loss == 0:
        # 50 is the middle of the scale: neither strong nor weak
        return 50.0
    # If there were no losses at all, RSI is at its maximum
    if avg_loss == 0:
        # 100 means "only went up" (and avoids dividing by zero below)
        return 100.0
    # RS = how big the average gains are compared with the average losses
    rs = avg_gain / avg_loss
    # Turn RS into a number between 0 and 100
    return 100 - (100 / (1 + rs))


def get_signal(prices):
    """Look at the prices and return "BUY", "SELL" or "HOLD"."""
    # Without enough prices the indicators aren't reliable, so do nothing
    if len(prices) < MIN_PRICES:
        # Play it safe
        return "HOLD"

    # Calculate the fast EMA (9) for every price
    fast = ema(prices, EMA_FAST)
    # Calculate the slow EMA (21) for every price
    slow = ema(prices, EMA_SLOW)
    # Calculate the current RSI
    current_rsi = rsi(prices)

    # Was the fast EMA below or equal to the slow EMA one price ago?
    was_below = fast[-2] <= slow[-2]
    # Is the fast EMA above the slow EMA now?
    is_above = fast[-1] > slow[-1]
    # A "cross up" means it was below and is now above (uptrend may be starting)
    crossed_up = was_below and is_above

    # Was the fast EMA above or equal to the slow EMA one price ago?
    was_above = fast[-2] >= slow[-2]
    # Is the fast EMA below the slow EMA now?
    is_below = fast[-1] < slow[-1]
    # A "cross down" means it was above and is now below (downtrend may be starting)
    crossed_down = was_above and is_below

    # Is RSI in the healthy buying zone (40 to 65)?
    rsi_ok_to_buy = RSI_BUY_MIN <= current_rsi <= RSI_BUY_MAX

    # BUY: trend just turned up AND momentum is healthy, not overheated
    if crossed_up and rsi_ok_to_buy:
        # Tell the bot to open a paper trade
        return "BUY"

    # SELL: overbought (RSI above 70) OR the trend just turned down
    if current_rsi > RSI_SELL_ABOVE or crossed_down:
        # Tell the bot to close the paper trade (ignored if there's nothing open)
        return "SELL"

    # Nothing interesting happened, so wait
    return "HOLD"
