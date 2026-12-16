# Paper trial: pass criteria

> **Current trial: Trial 3 (V4-C RSI pullback on 1-hour candles, 75% position size, online bot).** The text below was written for Trial 1 (the 20-day breakout) and stays unchanged as the record of what was promised then. Trial 3 uses the same rules **except** for the changes listed in its change-log entry at the bottom (2026-12-16, "Trial 3"): read that entry first. (Trial 2's entry is kept above it as the record.)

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
- 2026-12-16, **Trial 3** (set before Trial 3 started, so before any of its results existed):
  - **Trial 2 ended without a result.** The owner stopped it after about 5 hours (17:30 to 22:25 UTC), with 0 closed trades. The reason was the backtests, not Trial 2's own results: V1 lost -19.7% over 30 days, -63% over 180 days and -88.7% over 365 days, so a pass would not have meant much. Trial 2 neither passed nor failed. Its one open trade (bought 2026-12-16 19:45:21 UTC at $43,643.86) was closed at the market price by the bot's first round on the new strategy (2026-12-16 22:25:20 UTC, at $44,027.94: **+$6.78, +0.68%** after fees; final V1 balance **$1,006.78**), so the record is complete; that SELL is in the archived wallet (reason `TRIAL_ENDED`). Its wallet and trades are archived in the online bot's storage (`archive/ema9-21-rsi14-15m-<time>`).
  - **New strategy**, chosen by the owner from the backtests: **V4-C, RSI pullback**, on **1-hour** candles. Buys only while the last hourly close is above EMA 200. Buy when RSI 14 has dropped below 35 and then closes back above 40. Sell at a **-2% stop loss**, or by a **trailing stop**: once the price has been +3.5% above the buy, the stop moves to at least the buy price and trails 1% below the highest price since the buy. No EMA exit, no fixed target. No buys for 4 hours after a losing trade. Each trade uses **75% of the balance**. 0.1% fees. It runs on the online bot (`web/src/live.mts`), every 5 minutes, trading at the close of the 5-minute candle that just finished. New paper balance: **$1,000**.
  - **Criterion 1 is replaced:** at least **90 days** since the start **and** at least **15 closed trades** (owner's choice). Both must be true; if 90 days pass with fewer than 15 trades, the trial simply continues until the 15th trade closes.
  - **Criterion 2:** each live trade must match the backtest's trade (same direction) **within 15 minutes**, and the return must be within 3 percentage points. The backtest is the online bot's own code replayed over the trial dates (`web/src/live.mts`, `replayLive`). Checked before starting: running the live round function over the last 200 days gave the same 20 trades and the same return (+2.78%) as the V4-C backtest at 75%.
  - **Unchanged:** criteria 3, 4 and 5 (balance at or above $1,000; no single loss over 3%; worst drop no deeper than 20%) and every fail-early condition (balance below $850; drop over 20%; a single loss over 5%; an unexplained trade mismatch).
  - **Checking progress:** the dashboard (https://prime-trader-paper.netlify.app).
  - **Trial clock:** started with the online bot's first round on the new strategy while running: **2026-12-16 22:25:20 UTC**, with $1,000.
  - **Known before starting, so it can't be used later as an excuse:**
    - Backtest at 75%: bull market 2023-2024 **+23.4%** (BTC itself +465.8%), worst drop 10.7%, 35 trades a year; last 365 days (bear) **-0.9%**, worst drop 5.6%, 15 trades.
    - **Criterion 4 is at risk:** at 75%, a full -2% stop costs about 1.6% of the balance, but a price gap past the stop can cost more. The worst backtest loss at 75% was about 2.9% of the balance (2024-04-02), just under the 3% limit. One bad gap could fail criterion 4.
    - **15 trades will probably take longer than 90 days:** the backtests made about 15 trades a year in a bear market and about 23 a year in the bull market, and none while the price is below EMA 200. Expect 6-12 months.
    - **The edge is not proven:** in the bull backtest the average trade made +0.65%, only about 1.2 standard errors from zero; in the bear backtest it lost slightly. A pass would show the bot works as designed; it would be weak evidence that the strategy makes money.
