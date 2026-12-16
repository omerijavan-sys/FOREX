"""
data.py - gets BTC/USDT prices from Binance's public API.

PAPER TRADING ONLY: this file only READS prices. It never places orders,
and it needs no API key.

How to use it:
    from data import get_closing_prices
    prices = get_closing_prices()   # list of the last 100 closing prices, oldest first

Run it directly to test it:
    python data.py
"""

import time        # Lets us pause for 5 seconds before retrying
import requests    # Lets us call websites/APIs over the internet (pip install requests)

# --- Settings (these will move to config.py later) ---
BASE_URL = "https://api.binance.com"       # Main Binance API: tried first
FALLBACK_URL = "https://api.binance.us"    # Binance US: used automatically if the main one blocks your country (451)
SYMBOL = "BTCUSDT"                     # The pair we trade: Bitcoin priced in USDT
INTERVAL = "1m"                        # Candle size: 1 minute
NUM_PRICES = 100                       # How many closing prices we want back
RETRY_SECONDS = 5                      # How long to wait before trying again after an error
TIMEOUT_SECONDS = 10                   # Give up on a single request if Binance doesn't answer in time


def fetch_candles():
    """Ask Binance for recent candles once. Raises an error if anything goes wrong."""
    # The web address for Binance's candle ("kline") data
    url = BASE_URL + "/api/v3/klines"
    # Ask for one extra candle, because the newest one is still forming and we throw it away
    params = {"symbol": SYMBOL, "interval": INTERVAL, "limit": NUM_PRICES + 1}
    # Send the request and wait for the answer (but not longer than the timeout)
    response = requests.get(url, params=params, timeout=TIMEOUT_SECONDS)
    # If Binance answered with an error code (like 451 blocked, 429 too many requests), raise an error
    response.raise_for_status()
    # Turn the answer (JSON text) into a Python list of candles
    return response.json()


def get_closing_prices(max_retries=None):
    """Return the last 100 CLOSED 1-minute closing prices as a list of floats, oldest first.

    If something fails, it prints why, waits 5 seconds and tries again.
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
            # Ask Binance for the candles
            candles = fetch_candles()
            # The newest candle hasn't finished yet, so drop it (its price is still changing)
            closed_candles = candles[:-1]
            # Each candle is a list; position 4 is the closing price, sent as text, so turn it into a number
            prices = [float(candle[4]) for candle in closed_candles]
            # Keep only the last 100, just in case Binance sent more
            return prices[-NUM_PRICES:]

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
        except (ValueError, IndexError, TypeError, KeyError):
            # The answer wasn't in the shape we expected (broken or unexpected data)
            print(f"[data] Got unexpected data from Binance (attempt {attempt}).")

        # If we have a limit and we've reached it, stop trying
        if max_retries is not None and attempt >= max_retries:
            # Return an empty list so the caller knows we got nothing (strategy.py will say HOLD)
            print("[data] Giving up for now.")
            return []
        # Tell the user we're about to wait
        print(f"[data] Retrying in {RETRY_SECONDS} seconds...")
        # Pause before the next try, so we don't hammer Binance
        time.sleep(RETRY_SECONDS)


# This part only runs when you start the file directly: python data.py
if __name__ == "__main__":
    # Tell the user what's happening
    print(f"Fetching the last {NUM_PRICES} {INTERVAL} closing prices for {SYMBOL}...")
    # Get the prices (keeps retrying if the internet is down; press Ctrl+C to stop)
    prices = get_closing_prices()
    # Show how many we received
    print(f"Got {len(prices)} prices.")
    # The last item in the list is the newest closed price
    print(f"Latest BTC/USDT price: ${prices[-1]:,.2f}")
