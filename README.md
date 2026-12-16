# Prime Trader: BTC/USDT paper trading bot

> **PAPER MODE ONLY.** Fake money, real prices. This bot never places a real order and needs no API key.

**Strategy: 20-day breakout on daily candles.** Every 60 seconds the bot:
1. Gets the live BTC/USDT price and the last 100 **daily** candles from Binance's public API.
2. Checks the open trade's stop loss against the **live** price.
3. When a new daily candle has finished (every day at 00:00 UTC), checks the breakout rules and makes a pretend trade with a **$1,000 fake balance** if there's a signal. It acts at most once per day.
4. Prints a status line and saves every trade to `trades.csv`.

**Why this strategy?** The first strategy (EMA 9/21 + RSI) lost money in every test: −88% in 30 days on 1-minute candles, and −28% over a year on 1-hour candles. That includes 2024, when BTC rose 151%. This breakout made **+101% over about 6 years** in `trend_test.py`, with a worst drop of about 15%. That's evidence, not proof, which is why it's being paper traded first.

## The online bot (recommended for the trial)

**Dashboard: https://prime-trader-paper.netlify.app**

The same bot also runs online, so it keeps going when your computer is off. It's in the `web/` folder and hosted free on Netlify:

- A scheduled function checks the price every **5 minutes**, 24/7, and saves the fake wallet in Netlify Blobs storage.
- The dashboard shows the status, wallet, trial criteria and every trade. It refreshes every minute.
- **"Keep it running"** starts the bot (anyone with the link can press it). **"Pause"** asks for a password, so a stranger can't stop your trial. The password is the `CONTROL_PASSWORD` environment variable in Netlify (Project configuration → Environment variables); change it there, then redeploy.
- While paused, the bot still sells if the stop loss is hit. It just doesn't open new trades.
- The download links give `state.json` and `trades.csv` in the same format as the Python bot, so `python trial_report.py` works on them.
- It's a line-by-line TypeScript copy of the Python code (`web/src/`). It made the identical 34 trades over the 6-year backtest.
- **To redeploy** after a change: from `web/`, run `npx netlify deploy --prod` (after `npx netlify login` and `npx netlify link`). The saved wallet survives redeploys.

Don't run the Python bot and the online bot as the same trial. They keep separate wallets.

## How to run it on your computer

You need **Python 3.9 or newer**. Check with:

```bash
python --version
```

**1. Download the code** (or use GitHub's green "Code → Download ZIP" button):

```bash
git clone https://github.com/omerijavan-sys/FOREX.git
```

```bash
cd FOREX
```

**2. Install the one library it needs:**

```bash
pip install -r requirements.txt
```

**3. Start the bot:**

```bash
python main.py
```

You'll see something like:

```
==================================================
            PRIME TRADER - PAPER MODE
     Fake money, real prices. No real orders.
==================================================
Strategy: 20-day breakout | 1d candles | price check every 60s
Starting balance: $1,000.00 | max risk 2% per trade
Press Ctrl+C to stop.

2026-12-16 07:05:37 UTC | BTC $44,185.24 | HOLD | balance $1,000.00 | no position, buy > $62,217
```

**4. Stop it** with **Ctrl+C**. It prints a summary of the session: trades, wins, losses and total profit or loss.

**Check just the price connection:**

```bash
python data.py
```

**Check the paper trial against its pass criteria** (run it from the same folder as the bot, every month or so):

```bash
python trial_report.py
```

It shows each criterion from `TRIAL.md` as PASS, NOT YET or FAIL, replays the backtest over your exact trial dates to check that the bot matches it trade by trade, and gives a verdict: IN PROGRESS, PASSED, can no longer pass, or STOP AND INVESTIGATE.

**Test the live strategy on about 6 years of real daily prices:**

```bash
python trend_test.py
```

It compares the 20-day breakout (the live strategy, run with the same code), a 200-day trend rule, buying and holding BTC, and cash, both for the whole period and year by year.

**Test the old EMA/RSI strategy on the last 30 days of real prices:**

```bash
python backtest.py
```

Add a number of days to test a longer period, for example a full year:

```bash
python backtest.py 365
```

It prints the final balance, number of trades, win rate, biggest loss, max drawdown, and a comparison with simply buying and holding BTC. Trades go to `backtest_trades.csv`. To test another candle size, change `INTERVAL` at the top of `backtest.py` (for example `"4h"`).

## Trading rules

| Rule | Value |
|------|-------|
| Buy | the daily close is **above** the highest high of the previous 20 days |
| Sell | the daily close is **below** the lowest low of the previous 10 days |
| Stop loss | 2 × ATR(20) below the buy price, checked against the live price every minute. ATR is the typical daily price range over 20 days, so this is usually 5–10% |
| Take profit | none: winning trades run until the Sell rule triggers |
| Risk per trade | at most 2%: the trade is sized so hitting the stop loses 2% of the balance (usually about a quarter to a third of the balance goes in) |
| Positions | one at a time, buy then sell (no shorting) |
| Fees | 0.1% per buy and per sell, like Binance |

## The files

| File | What it does |
|------|--------------|
| `main.py` | Starts the bot, runs the 60-second loop and handles Ctrl+C |
| `data.py` | Gets daily candles and the live price from Binance, and retries if the internet fails |
| `strategy.py` | The live strategy (20-day breakout): returns BUY / SELL / HOLD and the stop price |
| `ema_strategy.py` | The old EMA 9/21 + RSI strategy, retired after losing money in every test. Kept for the old backtests |
| `trader.py` | The fake wallet: balance, stop loss, take profit and the `trades.csv` log |
| `backtest.py` | Replays recent real prices through the **old** EMA/RSI strategy and the trader, then prints the results |
| `experiments.py` | Compares variations of the **old** strategy fairly: picks the best on the older half of the period, then scores it on the newer half. Run `python experiments.py 1095` for 3 years |
| `trend_test.py` | Tests the live 20-day breakout (same code) and a 200-day trend rule over about 6 years |
| `trades.csv` | Your trade history, created on the first trade (open it in Excel or Google Sheets) |
| `state.json` | The bot's saved wallet, so restarts continue where they left off (created automatically) |
| `trial_report.py` | Checks the trial against every criterion in `TRIAL.md` and gives a verdict |
| `TRIAL.md` | **The paper trial's pass criteria**, fixed before the trial started: what counts as "proven" |
| `PLAN.md` | The original design plan |
| `CLAUDE.md` | Project rule: paper trading only |
| `web/` | The online version: dashboard (`public/`), scheduled bot and API (`netlify/functions/`), and the TypeScript copy of the strategy and trader (`src/`) |

## Troubleshooting

- **`... is blocked in your country (451). Switching to https://api.binance.us`**: this is normal and needs no action. The main Binance API isn't available in some countries (for example, the US), so the bot switches to Binance US by itself. Prices there can differ slightly from the main Binance site.
- **`Both Binance and Binance US block your country (451)`**: neither API is available where you are, so the bot needs a different price source.
- **`No connection to Binance`**: check your internet. The bot keeps retrying every 5 seconds by itself.
- **`ModuleNotFoundError: No module named 'requests'`**: run `pip install -r requirements.txt`.
- **No trades for a long time**: that's normal. The backtest made about 6 trades a year (one every ~2 months), and in a falling market there can be none for many months. The status line shows the price that would trigger the next buy.

## Good to know

- Signals come from **finished** daily candles, so a new signal can appear at most once a day. Expect about 6 trades a year.
- The strategy **loses on most trades** (about 6 in 10 in the backtest) and makes its money from a few big trends. A run of losses is expected, not a sign it's broken.
- The stop is checked against the live price every 60 seconds. If the price jumps past the stop between two checks, the loss can be bigger than 2%.
- **Stopping and restarting is safe.** The bot saves its wallet (balance, open trade and stop, past results) to `state.json` after every change, and picks up where it left off when you run `python main.py` again. While it's stopped, nothing watches the stop loss; when it restarts it checks the live price straight away.
- **To start over with a fresh $1,000,** stop the bot and delete `state.json` (and `trades.csv` if you also want a fresh trade history).
- If `state.json` gets damaged, the bot refuses to start and says so, rather than quietly wiping your paper record.
- **No real money** until the paper trial passes **every** criterion in `TRIAL.md`: at least 12 months, at least 6 trades, results matching the backtest, no net loss, and risk limits kept. Even then, real money is a separate decision (see `CLAUDE.md`).
- **The trial clock starts** the first time you run `python main.py`, and is saved in `state.json`. Restarts don't reset it; deleting `state.json` does.
