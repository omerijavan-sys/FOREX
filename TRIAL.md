# Paper trial: pass criteria

> **Current trial: Trial 2 (EMA 9/21 + RSI 14 on 15-minute candles, online bot).** The text below was written for Trial 1 (the 20-day breakout) and stays unchanged as the record of what was promised then. Trial 2 uses the same rules **except** for the changes listed in its change-log entry at the bottom (2026-12-16, "Trial 2"): read that entry first.

**Fixed on 2026-12-16, before any trial results exist.** These are the rules for deciding whether the 20-day breakout strategy (`strategy.py`) has "proven itself" in paper trading. They were set in advance on purpose, so the goalposts can't move after we see results.

## What the trial is for

The backtest (`trend_test.py`, Dec 2020 to Dec 2026) is the evidence that the strategy *can* make money: +101%, worst drop −14.5%, 38% of trades won, about **6 trades a year**. The paper trial checks two other things:

1. **The live bot does what the backtest does.** It finds the same signals, places the same stops and gets similar fills, with no bugs, missed days or surprises.
2. **The strategy keeps behaving like its history** in a period nobody has seen yet.

At about 6 trades a year, a few months can't prove profitability. Luck dominates small samples, which is why the minimum length below is a full year.

## Checking progress

Run `python trial_report.py` from the bot's folder. It checks every criterion below, including criterion 2 (it replays the backtest over the exact trial dates), and gives a verdict. Its limits are copied from this file; if this file is ever changed (see below), the script must be updated to match.

## The trial clock

- **Start:** the first time `python main.py` creates `state.json`. The date is saved there as `started_at`.
- **Restarts don't reset the clock.** Deleting `state.json` does, and resets the record too, so don't delete it during the trial.

## PASS: all five must be true

| # | Criterion | Why |
|---|-----------|-----|
| 1 | At least **12 months** since the start **and** at least **6 closed trades** | About a year of trades at the backtest's pace. Anything shorter is mostly luck |
| 2 | **Matches the backtest:** running the backtest over the exact trial dates gives the same trades (same direction, within 1 day) and a final balance within **3 percentage points** of the live paper balance | Proves the live bot is the strategy we tested, and that it didn't miss trades while it was off |
| 3 | Paper balance **at or above $1,000** at the end, after fees | It must at least not lose money |
| 4 | **No single loss bigger than 3%** of the balance at the time | The plan risks 2%; 1% extra allows for prices jumping past the stop |
| 5 | **Worst drop from a high point no deeper than 20%** | The backtest's worst was 14.5%; 20% leaves room without excusing a broken strategy |

## FAIL EARLY: stop the trial and investigate if any of these happen

- The balance falls **below $850**, or drops **more than 20%** from its highest point.
- **Any single loss bigger than 5%** of the balance. That points to a bug or a huge price gap, not normal trading.
- The bot makes a trade the backtest wouldn't have made, or misses one it would have, and we can't explain why.

A failed trial means the strategy goes back to testing, not that the rules get loosened until it passes.

## What passing means, and what it doesn't

- **Passing means real money may be *discussed*.** It doesn't mean go. Per `CLAUDE.md`, real money needs the owner's explicit decision, made separately.
- **Passing doesn't guarantee future profit.** It means the bot works as designed and the strategy didn't break down during one more year.

## Changing these rules

The criteria can only change **before** results are checked against them. Each change goes in the log below with the date and the reason. The original text above stays as it is, so it's always clear what was promised at the start.

## Change log

- 2026-12-16: criteria set.
- 2026-12-16 (before any results were checked): the trial runs on the online bot (`web/`, hosted on Netlify), not on `python main.py`, so it keeps going 24/7 without a computer left on. It is a line-by-line TypeScript copy of the Python bot; replaying the same ~6 years of daily candles through both gave the identical 34 trades and final balance ($2,013.97). It checks every 5 minutes instead of every 60 seconds, so a stop can fill a little further past its level. The trial clock started at its first check while running: **2026-12-16 16:35:19 UTC**. To run `trial_report.py`, download `state.json` and `trades.csv` from the dashboard into this folder first. The criteria themselves are unchanged.
- 2026-12-16, **Trial 2** (set before Trial 2 started, so before any of its results existed):
  - **Trial 1 ended without a result.** The owner stopped it after about 1 hour (0 trades), because the breakout strategy trades too rarely (about 6 trades a year; the next buy needed BTC to rise about 45%) to learn from quickly. This was not because of results: there were none. Trial 1 neither passed nor failed. Its saved wallet is archived in the online bot's storage.
  - **New strategy**, chosen by the owner: EMA 9/21 crossover + RSI 14 on **15-minute** candles, the original `PLAN.md` strategy. Buy when EMA 9 crosses above EMA 21 and RSI is 40-65. Sell when EMA 9 crosses below EMA 21, or at a **-1.5% stop loss**, or at a **+3% take profit**. Each trade uses the whole balance (2% risk / 1.5% stop, capped at 100%). 0.1% fees. It runs on the online bot (`web/`), every 5 minutes, trading at the close of the 5-minute candle that just finished.
  - **Criterion 1 is replaced:** at least **30 days** since the start **and** at least **20 closed trades** (owner's choice, so the trial gives an answer in a month).
  - **Criterion 2's timing is adapted to 15-minute candles:** each live trade must match the backtest's trade (same direction) **within 15 minutes**, instead of within 1 day. The backtest is the online bot's own code replayed over the trial dates (`web/src/report.mts`, `replay`), checked against an independent Python replay using `ema_strategy.py`'s maths: 238 trades over 60 days, 0 differences. The return must still be within 3 percentage points.
  - **Unchanged:** criteria 3, 4 and 5 (balance at or above $1,000; no single loss over 3%; worst drop no deeper than 20%) and every fail-early condition (balance below $850; drop over 20%; a single loss over 5%; an unexplained trade mismatch).
  - **Checking progress:** the dashboard (https://prime-trader-paper.netlify.app) checks every criterion and gives the verdict. `trial_report.py` was written for Trial 1 and doesn't apply to Trial 2.
  - **Trial clock:** starts with the online bot's first round on the new strategy while running (saved as `started_at`).
  - **Known before starting, so it can't be used later as an excuse:** the backtest of these exact rules lost money: -20.3% over the last 30 days (64 trades; its worst drop, 20.3%, would have hit the fail-early limit), -40.1% over 90 days, and -88.8% over a year, with 20% of trades winning. BTC itself fell 34%, 44% and 51% over those periods. Fees were about 11% of the balance per month. A 30-day, 20-trade pass would show the bot works; it would be weak evidence that the strategy makes money.
