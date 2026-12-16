"""
trial_report.py - checks the paper trial against the pass criteria in TRIAL.md.

PAPER ONLY: it just reads state.json and trades.csv, and replays the backtest. It never trades.

Run it from the same folder as the bot (where state.json and trades.csv are):
    python trial_report.py

It answers three questions:
    1. Has the trial passed all five criteria yet?
    2. Has any fail-early condition happened (stop and investigate)?
    3. Does the live bot match the backtest over the exact same dates?
"""

import csv                                    # To read trades.csv
import json                                   # To read state.json
import os                                     # To check which files exist
import contextlib                             # To hide the downloader's messages
import io                                     # (goes with the above)
from datetime import datetime, timezone       # To work with dates

import backtest                               # Its downloader (with the Binance US fallback)
import trend_test                             # The backtest engine; its S2 is the live strategy's own code
from data import get_current_price            # Live price, to value an open trade
from trader import FEE_PCT, STATE_FILE, TRADES_FILE

# --- The criteria from TRIAL.md (fixed 2026-12-16; change them only as TRIAL.md allows) ---
MIN_DAYS = 365              # 1: at least 12 months...
MIN_TRADES = 6              # ...and at least 6 closed trades
MATCH_DAYS = 1              # 2: live trades within 1 day of the backtest's...
MATCH_PCT_POINTS = 3        # ...and final balance within 3 percentage points
MAX_LOSS_PCT = 3            # 4: no single loss bigger than 3% of the balance
MAX_DRAWDOWN_PCT = 20       # 5: worst drop from a high no deeper than 20%
FAIL_BALANCE_FRACTION = 0.85  # Fail early: balance below $850 (85% of the start)
FAIL_LOSS_PCT = 5           # Fail early: any single loss bigger than 5%

DAY_MS = 86_400_000         # One day in milliseconds (Binance's time unit)


def to_ms(text):
    """Turn a time like '2026-12-16 07:05:37' (UTC) into milliseconds."""
    return int(datetime.strptime(text, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc).timestamp() * 1000)


def as_day(ms):
    """Turn milliseconds into a date like '2026-12-16'."""
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y-%m-%d")


def load_trial(state_file=STATE_FILE, trades_file=TRADES_FILE):
    """Read state.json and the trial's rows from trades.csv. Raises SystemExit with a clear message if missing."""
    # No state.json means the trial hasn't started
    if not os.path.exists(state_file):
        raise SystemExit(f"No {state_file} here: the trial hasn't started. Run 'python main.py' first "
                         f"(and run this report from the same folder).")
    with open(state_file) as f:
        state = json.load(f)
    if not state.get("started_at"):
        raise SystemExit(f"{state_file} has no start date. Run 'python main.py' once to record it.")
    start_ms = to_ms(state["started_at"])
    # Only trades made since the trial started count (trades.csv may hold older test runs)
    rows = []
    if os.path.exists(trades_file):
        with open(trades_file, newline="") as f:
            rows = [r for r in csv.DictReader(f) if r["time"] and to_ms(r["time"]) >= start_ms]
    return state, rows, start_ms


def account_numbers(state, rows, current_price):
    """Work out equity, losses and drawdown from the trial's trades."""
    start_balance = float(state["starting_balance"])
    # Account value now: cash, plus the open trade valued at the live price after the sell fee
    equity = float(state["balance"])
    if state.get("position"):
        equity += state["position"]["quantity"] * current_price * (1 - FEE_PCT)
    # Each closed trade's loss as a % of the account when the trade was opened
    loss_pcts = []
    # The account value after each closed trade (cash = whole account when nothing is open)
    points = [start_balance]
    for r in rows:
        if r["action"] == "SELL":
            pnl, after = float(r["pnl_usd"]), float(r["balance_after"])
            # Account before this trade = cash after it, minus what it made
            loss_pcts.append(max(0.0, -pnl / (after - pnl) * 100))
            points.append(after)
    points.append(equity)
    # Worst drop from any earlier high point
    peak, max_dd = points[0], 0.0
    for value in points:
        peak = max(peak, value)
        max_dd = max(max_dd, (peak - value) / peak * 100)
    return {"start": start_balance, "equity": equity, "closed": len(loss_pcts),
            "worst_loss_pct": max(loss_pcts, default=0.0), "max_dd": max_dd}


def compare_with_backtest(rows, start_ms, live_return_pct):
    """Replay the backtest over the trial's dates and compare it trade by trade with the live bot."""
    now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
    # Download from a bit before the start (the strategy needs ~30 days of history) until now
    backtest.INTERVAL, backtest.WINDOW = "1d", 40
    backtest.DAYS = (now_ms - start_ms) // DAY_MS + 1
    with contextlib.redirect_stdout(io.StringIO()):
        candles = backtest.download_candles()
    # The bot first acts on the newest daily candle that had finished when it started
    first = max(i for i, c in enumerate(candles) if c["time"] + DAY_MS <= start_ms)
    result = trend_test.run(candles, "S2", first, len(candles))
    # Only compare trades up to the end of the last finished day; newer ones can't be in the backtest yet
    cutoff = candles[-1]["time"] + DAY_MS
    expected = [t for t in result["log"] if t["reason"] != "END"]
    actual = [r for r in rows if to_ms(r["time"]) < cutoff]
    too_recent = len(rows) - len(actual)

    problems = []
    for k in range(max(len(expected), len(actual))):
        exp = expected[k] if k < len(expected) else None
        act = actual[k] if k < len(actual) else None
        if exp is None:
            problems.append(f"Live {act['action']} on {act['time'][:10]} at ${float(act['price']):,.0f}: "
                            f"the backtest made no such trade")
        elif act is None:
            problems.append(f"Backtest {exp['action']} on {as_day(exp['time'])} at ${exp['price']:,.0f}: "
                            f"the live bot missed it (was it switched off?)")
        elif act["action"] != exp["action"] or abs(to_ms(act["time"]) - exp["time"]) > (MATCH_DAYS + 0.05) * DAY_MS:
            problems.append(f"Live {act['action']} on {act['time'][:10]} vs backtest {exp['action']} "
                            f"on {as_day(exp['time'])}")
    # Compare overall returns in percentage points (the backtest closes any open trade at the last close)
    gap = abs(live_return_pct - result["ret"])
    if gap > MATCH_PCT_POINTS:
        problems.append(f"Live return {live_return_pct:+.1f}% vs backtest {result['ret']:+.1f}% "
                        f"(a {gap:.1f}-point gap; the limit is {MATCH_PCT_POINTS})")
    return {"problems": problems, "expected": len(expected), "actual": len(actual),
            "too_recent": too_recent, "backtest_ret": result["ret"]}


def report(state_file=STATE_FILE, trades_file=TRADES_FILE):
    """Print the trial report and return the overall verdict word."""
    state, rows, start_ms = load_trial(state_file, trades_file)
    # Value an open trade at the live price (or its entry price if Binance can't be reached)
    position = state.get("position")
    price = None
    if position:
        price = get_current_price() or position["entry_price"]
    nums = account_numbers(state, rows, price)
    days = (datetime.now(timezone.utc).timestamp() * 1000 - start_ms) / DAY_MS
    ret = (nums["equity"] / nums["start"] - 1) * 100

    # Criterion 2 needs the internet; don't let a network problem crash the report
    try:
        match = compare_with_backtest(rows, start_ms, ret)
    except Exception as error:
        match = {"error": str(error)}

    # Each criterion: (label, status, detail). Status is PASS, NOT YET, FAIL or UNKNOWN
    results = []
    enough = days >= MIN_DAYS and nums["closed"] >= MIN_TRADES
    results.append(("1. 12 months and 6 trades", "PASS" if enough else "NOT YET",
                    f"day {days:.0f} of {MIN_DAYS}, {nums['closed']} of {MIN_TRADES} closed trades"))
    if "error" in match:
        results.append(("2. Matches the backtest", "UNKNOWN", f"couldn't check: {match['error']}"))
    else:
        detail = (f"{match['actual']} live vs {match['expected']} backtest trades; "
                  f"return {ret:+.1f}% live vs {match['backtest_ret']:+.1f}% backtest")
        if match["too_recent"]:
            detail += f" ({match['too_recent']} trade(s) from today not compared yet)"
        results.append(("2. Matches the backtest", "FAIL" if match["problems"] else "PASS", detail))
    results.append(("3. Balance at or above start", "PASS" if nums["equity"] >= nums["start"] else "NOT YET",
                    f"${nums['equity']:,.2f} now ({ret:+.1f}%)" + (", incl. open trade" if position else "")))
    results.append(("4. No loss bigger than 3%", "PASS" if nums["worst_loss_pct"] <= MAX_LOSS_PCT else "FAIL",
                    f"worst single loss {nums['worst_loss_pct']:.1f}% of the balance"))
    results.append(("5. Drop no deeper than 20%", "PASS" if nums["max_dd"] <= MAX_DRAWDOWN_PCT else "FAIL",
                    f"worst drop {nums['max_dd']:.1f}% (from closed trades and today's value)"))

    # Fail-early conditions from TRIAL.md
    alarms = []
    if nums["equity"] < nums["start"] * FAIL_BALANCE_FRACTION:
        alarms.append(f"Balance ${nums['equity']:,.2f} is below ${nums['start'] * FAIL_BALANCE_FRACTION:,.0f}")
    if nums["max_dd"] > MAX_DRAWDOWN_PCT:
        alarms.append(f"Drop of {nums['max_dd']:.1f}% is deeper than {MAX_DRAWDOWN_PCT}%")
    if nums["worst_loss_pct"] > FAIL_LOSS_PCT:
        alarms.append(f"A single loss of {nums['worst_loss_pct']:.1f}% is bigger than {FAIL_LOSS_PCT}%")
    if "problems" in match:
        alarms += match["problems"]

    # Print it
    print("=" * 72)
    print("PAPER TRIAL REPORT  (criteria: TRIAL.md)".center(72))
    print("=" * 72)
    print(f"Started:  {state['started_at']} UTC   ({days:.0f} days ago)")
    if position:
        print(f"Open:     {position['quantity']:.6f} BTC bought at ${position['entry_price']:,.2f}, "
              f"now ${price:,.2f}, stop ${position['stop_loss']:,.2f}")
    print("-" * 72)
    for label, status, detail in results:
        print(f"{label:30} {status:8} {detail}")
    print("-" * 72)

    # The overall verdict
    statuses = [s for _, s, _ in results]
    if alarms:
        verdict = "STOP"
        print("VERDICT: STOP THE TRIAL AND INVESTIGATE (a fail-early condition from TRIAL.md):")
        for alarm in alarms:
            print(f"  - {alarm}")
    elif "FAIL" in statuses:
        verdict = "FAILED"
        print("VERDICT: The trial can no longer pass (a criterion has failed for good).")
        print("         Per TRIAL.md the strategy goes back to testing; the criteria don't get loosened.")
    elif all(s == "PASS" for s in statuses):
        verdict = "PASSED"
        print("VERDICT: PASSED every criterion. Real money may now be DISCUSSED, not used:")
        print("         that is a separate, explicit decision by the owner (CLAUDE.md, Rule #1).")
    else:
        verdict = "IN PROGRESS"
        print("VERDICT: IN PROGRESS. Nothing has gone wrong; keep the bot running.")
        if "UNKNOWN" in statuses:
            print("         (The backtest comparison couldn't run; try again when online.)")
    print("=" * 72)
    return verdict


if __name__ == "__main__":
    report()
