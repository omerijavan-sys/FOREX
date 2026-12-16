"""
data.py - gets BTC/USDT prices from Binance's public API.

PAPER TRADING ONLY: this file only READS prices. It never places orders,
and it needs no API key.

How to use it:
    from data import get_closed_candles, get_closing_prices, get_current_price
    candles = get_closed_candles()   # last 100 finished daily candles: [{"time", "open", "high", "low", "close"}, ...]
    prices = get_closing_prices()    # just their closing prices, oldest first
    price = get_current_price()      # the live BTC price right now

Run it directly to test it:
    python data.py
"""

import time        # Lets us pause for 5 seconds before retrying
import requests    # Lets us call websites/APIs over the internet (pip install requests)

# --- Settings (these will move to config.py later) ---
BASE_URL = "https://api.binance.com"       # Main Binance API: tried first
FALLBACK_URL = "https://api.binance.us"    # Binance US: used automatically if the main one blocks your country (451)
SYMBOL = "BTCUSDT"                         # The pair we trade: Bitcoin priced in USDT
INTERVAL = "1d"                            # Candle size: 1 day (the breakout strategy works on daily candles)
NUM_PRICES = 100                           # How many closing prices we want back
RETRY_SECONDS = 5                          # How long to wait before trying again after an error
TIMEOUT_SECONDS = 10                       # Give up on a single request if Binance doesn't answer in time


def request_binance(path, params, max_retries=None):
    """Call a Binance address and return its answer, retrying on errors.

    Returns the answer (already turned into Python lists/dicts), or None if we gave up.
    max_retries=None means keep trying forever; a number means give up after that many tries.
    If the main Binance API blocks your country, it switches to Binance US by itself.
    """
    # We may switch BASE_URL to Binance US below, so tell Python we mean the file-wide setting
    global BASE_URL
    # Count how many times we've tried
    attempt = 0
    # Keep looping until we succeed (or run out of retries)
    while True:
        # One more try
        attempt += 1
        try:
            # Send the request and wait for the answer (but not longer than the timeout)
            response = requests.get(BASE_URL + path, params=params, timeout=TIMEOUT_SECONDS)
            # If Binance answered with an error code (like 451 blocked, 429 too many requests), raise an error
            response.raise_for_status()
            # Turn the answer (JSON text) into Python lists/dicts and hand it back
            return response.json()

        except requests.exceptions.ConnectionError:
            # No internet, or Binance can't be reached at all
            print(f"[data] No connection to Binance (attempt {attempt}). Check your internet.")
        except requests.exceptions.Timeout:
            # Binance took too long to answer
            print(f"[data] Binance did not answer within {TIMEOUT_SECONDS}s (attempt {attempt}).")
        except requests.exceptions.HTTPError as error:
            # Binance answered, but with an error code; get the code number
            code = error.response.status_code
            # 451 means Binance blocks your country; if we haven't tried Binance US yet, switch to it
            if code == 451 and BASE_URL != FALLBACK_URL:
                # Explain what's happening
                print(f"[data] {BASE_URL} is blocked in your country (451). Switching to {FALLBACK_URL}.")
                # Use Binance US from now on (for the rest of this run)
                BASE_URL = FALLBACK_URL
                # Try again straight away: no need to wait, it's a different server
                continue
            # 451 again, even on Binance US: nothing more we can switch to
            elif code == 451:
                print("[data] Both Binance and Binance US block your country (451). "
                      "The bot needs a different price source to run here.")
            # 429 or 418 means we asked too often
            elif code in (418, 429):
                print(f"[data] Too many requests to Binance ({code}). Slowing down.")
            # Any other error code
            else:
                print(f"[data] Binance returned an error: HTTP {code} (attempt {attempt}).")
        except ValueError:
            # The answer wasn't valid JSON (broken data)
            print(f"[data] Got unexpected data from Binance (attempt {attempt}).")

        # If we have a limit and we've reached it, stop trying
        if max_retries is not None and attempt >= max_retries:
            # Tell the caller we got nothing
            print("[data] Giving up for now.")
            return None
        # Tell the user we're about to wait
        print(f"[data] Retrying in {RETRY_SECONDS} seconds...")
        # Pause before the next try, so we don't hammer Binance
        time.sleep(RETRY_SECONDS)


def get_closed_candles(max_retries=None):
    """Return the last 100 FINISHED candles, oldest first, as [{"time", "open", "high", "low", "close"}, ...].

    "time" is when the candle started, in Binance's milliseconds. Returns [] if we gave up.
    """
    # Ask for one extra candle, because the newest one is still forming and we throw it away
    params = {"symbol": SYMBOL, "interval": INTERVAL, "limit": NUM_PRICES + 1}
    # Keep asking until the answer looks right (or we give up)
    while True:
        # Ask Binance for the candles
        candles = request_binance("/api/v3/klines", params, max_retries)
        # Gave up: return an empty list (strategy.py will say HOLD)
        if candles is None:
            return []
        try:
            # Drop the newest candle (its price is still changing). Each candle is a list:
            # position 0 = start time, 1 = open, 2 = high, 3 = low, 4 = close (prices come as text)
            return [{"time": c[0], "open": float(c[1]), "high": float(c[2]),
                     "low": float(c[3]), "close": float(c[4])} for c in candles[:-1]][-NUM_PRICES:]
        except (TypeError, KeyError, IndexError, ValueError):
            # The answer wasn't a list of candles; report it and try again after a pause
            print(f"[data] Got unexpected candle data from Binance. Retrying in {RETRY_SECONDS} seconds...")
            # If we're only allowed limited tries, don't loop forever on bad data
            if max_retries is not None:
                return []
            # Pause before the next try
            time.sleep(RETRY_SECONDS)


def get_closing_prices(max_retries=None):
    """Return the last 100 finished closing prices as a list of floats, oldest first ([] if we gave up)."""
    # Take just the closing price from each finished candle
    return [candle["close"] for candle in get_closed_candles(max_retries)]


def get_current_price(max_retries=3):
    """Return the live BTC price right now, or None if Binance can't be reached.

    This is used for the stop loss, which must react within a minute, not once a day.
    """
    # Ask Binance for the latest traded price
    answer = request_binance("/api/v3/ticker/price", {"symbol": SYMBOL}, max_retries)
    try:
        # The answer looks like {"symbol": "BTCUSDT", "price": "97250.10"}; turn the price into a number
        return float(answer["price"])
    except (TypeError, KeyError, ValueError):
        # Gave up, or the answer had an unexpected shape
        return None


# This part only runs when you start the file directly: python data.py
if __name__ == "__main__":
    # Tell the user what's happening
    print(f"Fetching the last {NUM_PRICES} {INTERVAL} closing prices for {SYMBOL}...")
    # Get the prices (keeps retrying if the internet is down; press Ctrl+C to stop)
    prices = get_closing_prices()
    # Show how many we received, and the last finished candle's close
    print(f"Got {len(prices)} prices. Last finished {INTERVAL} close: ${prices[-1]:,.2f}")
    # Show the live price
    live = get_current_price()
    # It may be None if Binance stopped answering
    print(f"Live BTC/USDT price: ${live:,.2f}" if live else "Live price unavailable right now.")
