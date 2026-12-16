"""
trader.py - a fake wallet that "trades" BTC with pretend money.

PAPER TRADING ONLY: no real money, no orders sent anywhere.
Everything here is just numbers in memory, plus a log in trades.csv.

How to use it:
    from trader import PaperTrader
    trader = PaperTrader()             # starts with $1000
    trader.buy(97000, "breakout", stop_price=91000)  # opens a paper trade with a custom stop
    trader.check_exits(95500)          # call on every new price: closes at stop loss / take profit
    trader.sell(99000, "breakdown")
    print(trader.get_profit())

    trader = PaperTrader(state_file="state.json")   # live bot: loads the saved wallet if there is one,
                                                    # and saves it after every change

Rules it enforces:
    - Only one trade at a time: no buying if already holding.
    - Risk at most 2% of the balance per trade: the trade is sized so hitting the stop loses 2%.
    - With stop_price given (the live breakout strategy): that stop, and NO fixed take profit,
      so winning trades can keep running until the strategy says SELL.
    - Without stop_price (the old strategy and its backtests): stop -1.5%, take profit +3%.
    - Binance's 0.1% fee is charged on every buy and sell, so results stay realistic.
"""

import csv                       # Lets us write rows to a .csv file (opens in Excel/Sheets)
import json                      # Lets us save/load the wallet to state.json, so restarts don't lose it
import os                        # Lets us check whether trades.csv already exists
from datetime import datetime, timezone  # Lets us stamp each trade with the current time

# --- Settings (these will move to config.py later) ---
STARTING_BALANCE = 1000.0   # Pretend money we start with, in USDT
RISK_PER_TRADE = 0.02       # Never risk losing more than 2% of the balance on one trade
STOP_LOSS_PCT = 0.015       # Close the trade if price falls 1.5% below where we bought
TAKE_PROFIT_PCT = 0.03      # Close the trade if price rises 3% above where we bought
FEE_PCT = 0.001             # Binance charges 0.1% per trade
TRADES_FILE = "trades.csv"  # Where every trade is saved
STATE_FILE = "state.json"   # Where the live bot saves its wallet (balance, open trade) between runs

# The columns of trades.csv, in order
CSV_COLUMNS = ["time", "action", "price", "quantity", "reason",
               "pnl_usd", "pnl_pct", "balance_after"]


class PaperTrader:
    """A pretend trading account that holds USDT cash and at most one BTC position."""

    def __init__(self, starting_balance=STARTING_BALANCE, trades_file=TRADES_FILE, state_file=None):
        # Remember what we started with, so we can work out total profit later
        self.starting_balance = starting_balance
        # Cash we have right now (USDT)
        self.balance = starting_balance
        # The file where trades are written
        self.trades_file = trades_file
        # The open trade, or None if we're not holding anything
        self.position = None
        # A running list of every closed trade's profit/loss (in dollars)
        self.closed_pnls = []
        # The start time of the last candle the bot acted on (so a restart can't act on it twice)
        self.last_acted_candle = None
        # Where to save the wallet between runs (None = don't save, e.g. in backtests)
        self.state_file = state_file
        # True if we picked up where a previous run left off
        self.resumed = False
        # When the paper trial started (set on the first save; see TRIAL.md)
        self.started_at = None
        # If there's a saved wallet from a previous run, load it
        if state_file and os.path.exists(state_file):
            self._load_state()

    # ------------------------------------------------------------------ saving between runs

    def _load_state(self):
        """Load the wallet saved by a previous run. Raises ValueError if the file is damaged."""
        try:
            # Read the saved file
            with open(self.state_file) as f:
                saved = json.load(f)
            # Put every saved value back
            self.starting_balance = float(saved["starting_balance"])
            self.balance = float(saved["balance"])
            self.position = saved["position"]
            self.closed_pnls = [float(p) for p in saved["closed_pnls"]]
            self.last_acted_candle = saved.get("last_acted_candle")
            self.started_at = saved.get("started_at")
        except (OSError, ValueError, KeyError, TypeError) as error:
            # Don't silently start over: that would quietly throw away the paper record
            raise ValueError(f"{self.state_file} is damaged ({error}). Fix it, or delete it to start "
                             f"fresh with ${STARTING_BALANCE:,.0f}.") from error
        # Remember that we continued from a previous run
        self.resumed = True

    def save_state(self):
        """Save the wallet to state_file (if one was given)."""
        # Backtests don't use a state file
        if not self.state_file:
            return
        # The very first save marks the start of the paper trial
        if self.started_at is None:
            self.started_at = self._now()
        # Everything needed to continue exactly where we left off
        saved = {
            "starting_balance": self.starting_balance,
            "balance": self.balance,
            "position": self.position,
            "closed_pnls": self.closed_pnls,
            "last_acted_candle": self.last_acted_candle,
            "started_at": self.started_at,
            "saved_at": self._now(),
        }
        # Write to a temporary file first, then swap it in: if the computer crashes mid-write,
        # the old state.json is still intact instead of half-written
        temp_file = self.state_file + ".tmp"
        with open(temp_file, "w") as f:
            json.dump(saved, f, indent=2)
        os.replace(temp_file, self.state_file)

    def mark_candle_acted(self, candle_time):
        """Remember that the bot has acted on this candle, and save it."""
        # Only save if it actually changed
        if candle_time != self.last_acted_candle:
            self.last_acted_candle = candle_time
            self.save_state()

    # ------------------------------------------------------------------ helpers

    def is_holding(self):
        """True if we currently have an open trade."""
        # If position is not None, we're holding BTC
        return self.position is not None

    def _position_value(self, price, stop_price):
        """How much money to put into a trade, following the 2% risk rule."""
        # The most we're willing to lose on this trade, e.g. 2% of $1000 = $20
        money_at_risk = self.balance * RISK_PER_TRADE
        # How far below the entry the stop is, as a fraction (e.g. 0.06 = 6%)
        stop_distance = (price - stop_price) / price
        # The trade size that loses exactly $20 at the stop, e.g. $20 / 0.06 = $333
        ideal_size = money_at_risk / stop_distance
        # We can't spend more than we have (no borrowing), so cap it at our balance
        return min(ideal_size, self.balance)

    def _now(self):
        """The current time in UTC, as text like 2026-12-16 14:05:00."""
        # Use UTC so times are the same wherever you run the bot
        return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")

    def _save_trade(self, action, price, quantity, reason, pnl_usd="", pnl_pct=""):
        """Add one row to trades.csv (and write the header the first time)."""
        # Is this a brand-new or empty file? Then it needs a header row first
        needs_header = not os.path.exists(self.trades_file) or os.path.getsize(self.trades_file) == 0
        # Open the file in "append" mode so old trades are kept
        with open(self.trades_file, "a", newline="") as f:
            # A helper that writes Python dicts as CSV rows
            writer = csv.DictWriter(f, fieldnames=CSV_COLUMNS)
            # Write the column names once
            if needs_header:
                writer.writeheader()
            # Write this trade
            writer.writerow({
                "time": self._now(),                       # When it happened
                "action": action,                          # BUY or SELL
                "price": f"{price:.2f}",                   # The BTC price we traded at
                "quantity": f"{quantity:.8f}",             # How much BTC (8 decimals, like Binance)
                "reason": reason,                          # Why we traded
                "pnl_usd": pnl_usd,                        # Profit/loss in dollars (SELL only)
                "pnl_pct": pnl_pct,                        # Profit/loss in percent (SELL only)
                "balance_after": f"{self.balance:.2f}",    # Cash left after this trade
            })

    # ------------------------------------------------------------------ trading

    def buy(self, price, reason="BUY signal", stop_price=None):
        """Open a paper trade at this price. Returns True if it bought, False if not.

        stop_price: where to sell if the price falls. If not given, -1.5% with a +3% take profit.
        """
        # Safety check: a price must be a positive number
        if price is None or price <= 0:
            # Refuse bad prices instead of doing strange maths
            print(f"[trader] Ignored BUY: invalid price {price}.")
            return False
        # Rule: only one trade at a time
        if self.is_holding():
            # Explain why nothing happened
            print("[trader] Ignored BUY: already holding a position.")
            return False
        # No custom stop given: use the fixed -1.5% stop and +3% take profit
        if stop_price is None:
            stop_price = price * (1 - STOP_LOSS_PCT)
            take_profit = price * (1 + TAKE_PROFIT_PCT)
        # Custom stop given: no fixed take profit (the strategy decides when to sell)
        else:
            take_profit = None
        # A stop must be below the buy price, otherwise the trade makes no sense
        if not 0 < stop_price < price:
            print(f"[trader] Ignored BUY: stop ${stop_price:,.2f} must be below the price ${price:,.2f}.")
            return False
        # Work out how many dollars to put in (2% risk rule, capped at balance)
        spend = self._position_value(price, stop_price)
        # Too little money left to trade sensibly
        if spend < 1:
            # Explain why nothing happened
            print(f"[trader] Ignored BUY: balance too low (${self.balance:.2f}).")
            return False
        # Binance's fee on the buy
        fee = spend * FEE_PCT
        # BTC we get for what's left after the fee
        quantity = (spend - fee) / price
        # Take the money out of our cash
        self.balance -= spend
        # Remember everything about this trade
        self.position = {
            "entry_price": price,                               # Where we bought
            "quantity": quantity,                               # How much BTC we hold
            "cost": spend,                                      # Total dollars spent (fee included)
            "stop_loss": stop_price,                            # Sell if price drops to here
            "take_profit": take_profit,                         # Sell if price rises to here (None = no target)
            "opened_at": self._now(),                           # When we bought
        }
        # Save the wallet first, so a crash right now can't lose the trade
        self.save_state()
        # Save the trade to trades.csv
        self._save_trade("BUY", price, quantity, reason)
        # Show what happened
        target_text = f"${take_profit:,.2f}" if take_profit else "none (strategy exit)"
        print(f"[trader] BUY  {quantity:.6f} BTC @ ${price:,.2f} (${spend:,.2f}) | "
              f"stop ${stop_price:,.2f} | target {target_text} | cash ${self.balance:,.2f} | {reason}")
        # Tell the caller it worked
        return True

    def sell(self, price, reason="SELL signal"):
        """Close the open paper trade at this price. Returns True if it sold, False if not."""
        # Safety check: a price must be a positive number
        if price is None or price <= 0:
            # Refuse bad prices
            print(f"[trader] Ignored SELL: invalid price {price}.")
            return False
        # Can't sell what we don't have
        if not self.is_holding():
            # Explain why nothing happened
            print("[trader] Ignored SELL: nothing to sell.")
            return False
        # Short name for the open trade
        pos = self.position
        # Dollars we get for our BTC at this price, before fees
        proceeds = pos["quantity"] * price
        # Binance's fee on the sell
        fee = proceeds * FEE_PCT
        # Dollars that actually land back in our cash
        cash_back = proceeds - fee
        # Profit or loss = what we got back minus what we spent (both fees included)
        pnl = cash_back - pos["cost"]
        # Same thing as a percentage of what we spent
        pnl_pct = pnl / pos["cost"] * 100
        # Put the money back into our cash
        self.balance += cash_back
        # Remember this result for get_profit() and stats
        self.closed_pnls.append(pnl)
        # We no longer hold anything
        self.position = None
        # Save the wallet first, so a crash right now can't lose the result
        self.save_state()
        # Save the trade to trades.csv
        self._save_trade("SELL", price, pos["quantity"], reason, f"{pnl:.2f}", f"{pnl_pct:.2f}")
        # Show what happened, with a + sign for profits
        print(f"[trader] SELL {pos['quantity']:.6f} BTC @ ${price:,.2f} | "
              f"P&L {pnl:+,.2f} ({pnl_pct:+.2f}%) | balance ${self.balance:,.2f} | {reason}")
        # Tell the caller it worked
        return True

    def check_exits(self, price):
        """Call this on every new price. Sells automatically at stop loss or take profit.

        Returns "STOP_LOSS", "TAKE_PROFIT", or None if nothing happened.
        """
        # Nothing open means nothing to protect
        if not self.is_holding():
            return None
        # Price fell to (or below) the stop loss: cut the loss
        if price <= self.position["stop_loss"]:
            # Close the trade and record why
            self.sell(price, "STOP_LOSS")
            return "STOP_LOSS"
        # Price rose to (or above) the take profit, if this trade has one: lock in the gain
        if self.position["take_profit"] and price >= self.position["take_profit"]:
            # Close the trade and record why
            self.sell(price, "TAKE_PROFIT")
            return "TAKE_PROFIT"
        # Price is between the two levels: keep holding
        return None

    # ------------------------------------------------------------------ results

    def get_profit(self, current_price=None):
        """Total profit/loss in dollars since we started.

        Without a price: counts closed trades only.
        With a price: also counts what the open trade is worth right now (after the sell fee).
        """
        # Start from our cash compared with what we started with
        profit = self.balance - self.starting_balance
        # If we're holding and know the current price, add the open trade's value
        if self.is_holding() and current_price:
            # What we'd get if we sold right now, after the fee
            profit += self.position["quantity"] * current_price * (1 - FEE_PCT)
        # If we're holding but don't know the price, value the trade at what we paid
        elif self.is_holding():
            # Assume it's worth its cost (no gain, no loss yet)
            profit += self.position["cost"]
        # Round to cents
        return round(profit, 2)
