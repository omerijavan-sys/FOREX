"""
main.py - starts the bot and runs it every 60 seconds.

PAPER TRADING ONLY: fake money, real prices. No real orders are ever sent.

Run it with:
    python main.py
Stop it with Ctrl+C.
"""

import time                              # For pausing between rounds
from datetime import datetime, timezone  # For the time shown on each line

from data import get_closing_prices      # Gets the last 100 BTC/USDT closing prices
from strategy import get_signal, rsi     # Decides BUY / SELL / HOLD, and calculates RSI
from trader import PaperTrader           # The fake wallet that "trades"

LOOP_SECONDS = 60   # How often the bot checks the market


def print_banner(trader):
    """Show a clear startup message so nobody mistakes this for real trading."""
    # A line of = signs to frame the banner
    line = "=" * 50
    # Top of the banner
    print(line)
    # The bot's name and mode, centred
    print("PRIME TRADER - PAPER MODE".center(50))
    # Remind the user that no real money is involved
    print("Fake money, real prices. No real orders.".center(50))
    # Bottom of the banner
    print(line)
    # Starting balance and how often we check
    print(f"Starting balance: ${trader.balance:,.2f} | checking every {LOOP_SECONDS}s")
    # How to stop
    print("Press Ctrl+C to stop.\n")


def run_once(trader):
    """One round: get prices, get a signal, trade if needed, print a status line.

    Returns the price it used (or None if there were no prices).
    """
    # 1. Get prices (data.py keeps retrying by itself if the internet is down)
    prices = get_closing_prices()
    # If we somehow got nothing, skip this round
    if not prices:
        print("[main] No prices this round, skipping.")
        return None
    # The newest closed 1-minute price is the price we "trade" at
    price = prices[-1]

    # Safety first: if a trade is open, check stop loss / take profit before anything else
    exit_reason = trader.check_exits(price)

    # 2. Ask the strategy what to do
    signal = get_signal(prices)

    # 3. Act on the signal (only if it makes sense right now)
    if exit_reason:
        # We just closed at stop loss / take profit; don't jump straight back in this same round
        pass
    elif signal == "BUY" and not trader.is_holding():
        # Open a paper trade, noting the RSI as the reason
        trader.buy(price, f"EMA9 crossed above EMA21, RSI {rsi(prices):.1f}")
    elif signal == "SELL" and trader.is_holding():
        # Close the paper trade
        trader.sell(price, f"SELL signal, RSI {rsi(prices):.1f}")

    # 4. Print a one-line status
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")  # Current time
    holding = "HOLDING" if trader.is_holding() else "no position"        # Are we in a trade?
    print(f"{now} | BTC ${price:,.2f} | RSI {rsi(prices):5.1f} | {signal:<4} | "
          f"balance ${trader.balance:,.2f} | {holding}")
    # Hand the price back so main() can use it in the final summary
    return price


def print_summary(trader, last_price):
    """Show how the session went when the user stops the bot."""
    # Count closed trades that made money
    wins = sum(1 for pnl in trader.closed_pnls if pnl > 0)
    # Count closed trades that lost money (or broke even)
    losses = len(trader.closed_pnls) - wins
    # Heading
    print("\n" + "=" * 50)
    print("Stopped. Session summary (paper money):")
    # Number of finished trades and the win/loss split
    print(f"  Closed trades: {len(trader.closed_pnls)}  (wins {wins}, losses {losses})")
    # Cash at the end
    print(f"  Cash balance:  ${trader.balance:,.2f}")
    # Warn if a trade is still open (it's simply forgotten when the program ends)
    if trader.is_holding():
        print(f"  Open trade:    bought at ${trader.position['entry_price']:,.2f} (not closed)")
    # Total profit, counting the open trade at the last known price
    print(f"  Total P&L:     ${trader.get_profit(last_price):+,.2f}")
    # All trades are in the CSV
    print(f"  Trades saved in {trader.trades_file}")
    print("=" * 50)


def main():
    """Start the bot and keep it running until Ctrl+C."""
    # Create the fake wallet with $1000
    trader = PaperTrader()
    # Show the banner
    print_banner(trader)
    # Remember the last price we saw, for the summary
    last_price = None
    try:
        # Run forever
        while True:
            # Note when this round started
            started = time.time()
            try:
                # Do one round of work, and remember the price it saw
                last_price = run_once(trader) or last_price
            except KeyboardInterrupt:
                # Let Ctrl+C reach the outer handler
                raise
            except Exception as error:
                # Any unexpected error: report it and keep the bot alive
                print(f"[main] Unexpected error, continuing next round: {error}")
            # Wait until 60 seconds have passed since the round started
            time.sleep(max(0, LOOP_SECONDS - (time.time() - started)))
    except KeyboardInterrupt:
        # Ctrl+C pressed: stop cleanly with a summary instead of an ugly error
        print_summary(trader, last_price)


# Only start the bot when this file is run directly: python main.py
if __name__ == "__main__":
    main()
