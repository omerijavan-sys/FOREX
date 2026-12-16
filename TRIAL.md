# Paper trial: pass criteria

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
