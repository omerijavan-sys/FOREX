"""
main.py - starts the bot and runs it every 60 seconds.

Strategy: 20-day breakout on daily candles (see strategy.py).
Every 60 seconds it checks the LIVE price against the stop loss.
Signals use finished daily candles (a new one every day at 00:00 UTC),
so it acts on a signal at most once per day. Expect about 6 trades a year (one every ~2 months).

PAPER TRADING ONLY: fake money, real prices. No real orders are ever sent.

Run it with:
    python main.py
Stop it with Ctrl+C.
"""

import time                              # For pausing between rounds
from datetime import datetime, timezone  # For the time shown on each line

from data import get_closed_candles, get_current_price, INTERVAL  # Finished candles + live price
from strategy import (get_signal, stop_price, breakout_levels,  # The 20-day breakout strategy
                      BREAKOUT_DAYS, EXIT_DAYS)
from trader import PaperTrader, STATE_FILE  # The fake wallet that "trades", and where it's saved

LOOP_SECONDS = 60   # How often the bot checks the live price (for the stop loss)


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
    print(f"Strategy: {BREAKOUT_DAYS}-day breakout | {INTERVAL} candles | price check every {LOOP_SECONDS}s")
    if trader.resumed:
        # Continuing a previous run: show where we are
        print(f"Paper trial started {trader.started_at} UTC (pass criteria: TRIAL.md)")
        print(f"Resumed from {STATE_FILE}: balance ${trader.balance:,.2f} | "
              f"{len(trader.closed_pnls)} closed trades | total P&L ${trader.get_profit():+,.2f}")
        if trader.is_holding():
            pos = trader.position
            print(f"Open trade: {pos['quantity']:.6f} BTC bought at ${pos['entry_price']:,.2f} "
                  f"on {pos.get('opened_at', '?')}, stop ${pos['stop_loss']:,.2f}")
    else:
        # A brand-new run
        print(f"Starting balance: ${trader.balance:,.2f} | max risk 2% per trade (new run, saved to {STATE_FILE})")
    # How to stop
    print("Press Ctrl+C to stop.\n")


def run_once(trader):
    """One round: get prices, protect any open trade, act on a NEW day's signal, print a status line.

    Returns the price it used (or None if there were no prices).
    """
    # 1. Get the last 100 finished daily candles (data.py keeps retrying if the internet is down)
    candles = get_closed_candles()
    # If we somehow got nothing, skip this round
    if not candles:
        print("[main] No prices this round, skipping.")
        return None
    # The start time of the newest finished candle: tells us when a new day has finished
    newest_candle = candles[-1]["time"]

    # The live price right now; if it's unavailable, fall back to the last finished close
    price = get_current_price() or candles[-1]["close"]

    # Safety first: check the open trade's stop loss against the LIVE price, every round
    exit_reason = trader.check_exits(price)

    # 2. Ask the strategy what to do (it only changes when a new daily candle finishes, at 00:00 UTC)
    signal = get_signal(candles, trader.is_holding())

    # Is this a candle we haven't acted on yet? (A signal stays the same all day,
    # so without this the bot could buy again right after a stop loss on the same day.)
    new_candle = newest_candle != trader.last_acted_candle

    # 3. Act on the signal, at most once per candle
    if new_candle:
        # Mark this candle as handled, whatever we decide below (saved, so a restart won't redo it)
        trader.mark_candle_acted(newest_candle)
        if exit_reason:
            # We were just stopped out; don't jump straight back in
            pass
        elif signal == "BUY":
            # Open a paper trade at the live price, with the stop 2 x ATR below it
            trader.buy(price, f"Close broke above the {BREAKOUT_DAYS}-day high",
                       stop_price=stop_price(candles, price))
        elif signal == "SELL":
            # Close the paper trade at the live price
            trader.sell(price, f"Close fell below the {EXIT_DAYS}-day low")

    # 4. Print a one-line status, with the levels that would trigger the next BUY or SELL
    high_20, low_10 = breakout_levels(candles)                           # Today's trigger levels
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")  # Current time
    if trader.is_holding():
        # Show the stop and the exit level while in a trade
        status = f"HOLDING, stop ${trader.position['stop_loss']:,.0f}, exit < ${low_10:,.0f}"
    else:
        # Show what close would trigger a buy
        status = f"no position, buy > ${high_20:,.0f}"
    print(f"{now} | BTC ${price:,.2f} | {signal:<4} | balance ${trader.balance:,.2f} | {status}")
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
    print("Stopped. Summary since the first run (paper money):")
    # Number of finished trades and the win/loss split
    print(f"  Closed trades: {len(trader.closed_pnls)}  (wins {wins}, losses {losses})")
    # Cash at the end
    print(f"  Cash balance:  ${trader.balance:,.2f}")
    # Mention the open trade: it's saved and will be picked up again next time
    if trader.is_holding():
        print(f"  Open trade:    bought at ${trader.position['entry_price']:,.2f} (kept, continues next run)")
    # Total profit, counting the open trade at the last known price
    print(f"  Total P&L:     ${trader.get_profit(last_price):+,.2f}")
    # All trades are in the CSV
    print(f"  Trades saved in {trader.trades_file}, wallet saved in {STATE_FILE}")
    print("=" * 50)


def main():
    """Start the bot and keep it running until Ctrl+C."""
    # Load the saved wallet if there is one, otherwise start fresh with $1000
    try:
        trader = PaperTrader(state_file=STATE_FILE)
    except ValueError as error:
        # The saved file is damaged: stop rather than silently starting over
        print(f"[main] Can't start: {error}")
        return
    # Save straight away, so a brand-new trial gets its start date recorded
    trader.save_state()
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
