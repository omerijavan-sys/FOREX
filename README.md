# Prime Trader: BTC/USDT paper trading bot

> **PAPER MODE ONLY.** Fake money, real prices. This bot never places a real order and needs no API key.

> **Two bots, two strategies.** The **online bot** (dashboard below) runs the current paper trial with **V4-C, an RSI pullback strategy on 1-hour candles** (75% position size). The **Python bot** described next (`python main.py`) still uses the 20-day breakout.

**Python bot strategy: 20-day breakout on daily candles.** Every 60 seconds the bot:
1. Gets the live BTC/USDT price and the last 100 **daily** candles from Binance's public API.
2. Checks the open trade's stop loss against the **live** price.
3. When a new daily candle has finished (every day at 00:00 UTC), checks the breakout rules and makes a pretend trade with a **$1,000 fake balance** if there's a signal. It acts at most once per day.
4. Prints a status line and saves every trade to `trades.csv`.

**Why this strategy?** The first strategy (EMA 9/21 + RSI) lost money in every test: −88% in 30 days on 1-minute candles, and −28% over a year on 1-hour candles. That includes 2024, when BTC rose 151%. This breakout made **+101% over about 6 years** in `trend_test.py`, with a worst drop of about 15%. That's evidence, not proof, which is why it's being paper traded first.

## The online bot (runs the current paper trial)

**Dashboard: https://prime-trader-paper.netlify.app**

The online bot runs on Netlify, so it keeps going when your computer is off. It's in the `web/` folder.

> **It uses a different strategy from the Python bot.** Online: **V4-C RSI pullback on 1-hour candles, 75% position size** (Trial 3, see `TRIAL.md`). The Python bot (`main.py`) still runs the 20-day breakout. Earlier online strategies (the breakout, then V1 EMA 9/21 + RSI on 15-minute candles) are archived in Netlify Blobs under `archive/…`.

**Strategy (online, `web/src/live.mts`):**
- **Trend filter:** only buys while the last finished 1-hour candle closed **above EMA 200**. Below it, it stays in cash.
- **Buy:** RSI 14 drops **below 35**, then a finished 1-hour candle closes with RSI back **above 40** (buy the bounce).
- **Sell:** a **−2% stop loss**, or a **trailing stop**: once the price has been **+3.5%** above the buy, the stop moves to at least the buy price and trails **1% below the highest price**. No EMA exit, no fixed target.
- **Cooldown:** no buys for 4 hours after a losing trade.
- Each trade uses **75% of the balance**. 0.1% fees on every buy and sell.

**How it works:**
- A scheduled function runs every **5 minutes**, 24/7. Each round it:
  1. takes the close of the 5-minute candle that just finished as the price;
  2. checks the stop loss and trailing stop;
  3. acts on a new 1-hour candle's signal, at most once per candle.

  The fake wallet is saved in Netlify Blobs storage.
- The dashboard shows:
  - the status and wallet
  - **EMA 200** and whether the price is above it, and the **current RSI 14** on a meter marking 35 and 40
  - the **RSI state**: waiting for RSI below 35 → waiting for a cross back above 40 → in trade
  - while in a trade: the **stop or trailing stop price**, the highest price since the buy, and where trailing starts
  - the trial criteria and every trade

  It refreshes every minute.
- **"Keep it running"** starts the bot. Anyone with the link can press it. **"Pause"** asks for a password, so a stranger can't stop your trial. The password is the `CONTROL_PASSWORD` environment variable in Netlify (Project configuration → Environment variables). To change it, edit it there, then redeploy.
- While paused, the bot still sells at the stop or trailing stop. It just doesn't open new trades.
- Expect long quiet stretches: the backtests made about 15–25 trades a year, and none while the price is below EMA 200.

**Monitoring** (`web/src/monitor.mts`; it records and reports, it never decides a trade):
- **Health check** on the dashboard: last run, next run, the last BTC price fetched, and errors from the last 24 hours. It's **green** when the bot ran in the last 12 minutes and its last run worked, **red** otherwise.
- **Trade log:** every paper trade as one row: entry, exit, exit reason, profit/loss and balance after. The raw rows are still in `trades.csv`.
- **Daily summary:** the first run of each UTC day logs BTC price, EMA 200, RSI, the RSI state and the balance, trade or no trade. It's on the dashboard and in `/api/daily.csv`, and it's also written to the function log.
- **Weekly Telegram report** every Sunday at **18:00 East Africa Time** (15:00 UTC): trial day and trades, balance and P&L, position, BTC vs EMA 200, RSI and its state, health (last run, errors in the last 7 days) and the 3 buy conditions with yes/no. The 5-minute bot sends it from its first run after 15:00 UTC on Sunday and saves the date, so it goes out once per Sunday. If Telegram fails, it tries 3 times at most. **Send weekly report now** on the dashboard sends one as a test (control password needed); a test doesn't count as that week's report.
- **Telegram alerts** on every buy and sell. They need two Netlify environment variables, `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`; neither is in the code. Without them, the bot writes `alert would have sent: ...` to the function log instead. A failed alert never stops the bot.

**Setting up Telegram alerts:**
1. In Telegram, message **@BotFather**, send `/newbot`, and pick a name and a username ending in `bot`. BotFather replies with a **token** like `123456789:AA...`. Keep it secret.
2. Open a chat with your new bot and send it any message, such as "hi". A bot can't message you until you've written to it first.
3. In a browser, open `https://api.telegram.org/bot<TOKEN>/getUpdates`, with your token in place of `<TOKEN>`. Find `"chat":{"id":...}`; that number is your **chat ID**.
4. In Netlify, go to Project configuration → Environment variables and add `TELEGRAM_BOT_TOKEN` (the token) and `TELEGRAM_CHAT_ID` (the number). Mark the token as a secret.
5. Redeploy (Deploys → Trigger deploy) so the functions pick up the variables. The dashboard's health check then shows "Telegram alerts: set", and the next buy or sell arrives in Telegram. To check it straight away, tap **Send test Telegram alert** in the health check (it asks for the control password, sends "Prime Trader alerts working", and places no trade).

**Backtest page:** the dashboard's **"Backtests"** button opens https://prime-trader-paper.netlify.app/backtest. Press **Run backtest** and it runs V1 (the live strategy until 2026-12-16, now retired) over the last 30 days of Binance 15-minute candles, starting from $1,000. It shows the final balance, total trades, win rate, best and worst trade, and the last 10 trades, and says plainly whether the strategy lost money. It uses V1's own code (`web/src/backtest.mts` calls the same `runTick`), and it never touches the live wallet.

**Strategy V2 (tested, never live):** `web/src/v2/`. It uses 1-hour candles, only buys when the price is above EMA 200, buys on an EMA 9/21 cross up with RSI 45–65, waits 4 hours after a losing trade, and puts 25% of the balance into each trade. Stop (−1.5%) and target (+3%) are the same as V1. The backtest page compares both on the same prices over the last **30, 180 and 365 days**, with one button each ("Compare V1 vs V2", "Run 180d", "Run 365d"). Long periods download up to ~150,000 candles in 1,000-candle pages and take about 6 seconds. Results are saved for 15 minutes, so repeat clicks are instant. For longer periods, with a month-by-month view of V2, run `node scripts/compare.mts 180 365` from `web/`.

**Strategy V3 (tested, never live):** `web/src/v3/`. It buys exactly like V2 but exits differently. There's no EMA cross-down exit and no +3% target. Instead it has a −2% stop, and once the price has been +2% above the entry the stop moves to at least break-even, then trails 1.5% below the highest price. The backtest page compares V2 vs V3 over 180 and 365 days, including average win, average loss and biggest win. To try all 27 combinations of V3's exit settings (stop, trail start, trail distance), with an overfitting check, run `node scripts/sweep_v3.mts` from `web/`.

**V4 entry test:** `web/src/v4/`. It compares three entries with identical exits: −2% stop, trailing from +3.5%, 1% trail, 25% position, 4-hour cooldown, and only above EMA 200 on 1-hour candles. The entries are A) EMA 9/21 cross + RSI 45–65, B) 20-hour breakout + RSI < 70, and C) RSI pullback below 35, then back above 40. To run it, use `node scripts/compare_v4.mts` from `web/`. Entry C at 75% is now the live strategy.

**Bull vs bear test:** `node scripts/compare_periods.mts` (from `web/`) runs V2, V3 and V4 A/B/C on the 2023–2024 bull run (BTC +466%) and on the last 365 days. It downloads about 210,000 five-minute candles in 1,000-candle pages and reports any gaps in the data. `node scripts/sizing.mts` tests V3 and V4-C at 25%, 50%, 75% and 100% position size on both periods. It measures drawdown every 5 minutes, with the open trade counted. `node scripts/multi_asset.mts` runs V4-C on BTC, ETH, SOL and BNB with one shared $1,000 wallet (75% per trade, one open trade at a time, first signal wins) and compares it with BTC-only V4-C on both periods. It first checks that BTC alone through that code gives exactly the BTC-only trades. Result: it didn't help. Bull −41.0% (vs +23.4% BTC only, worst drop 50.9%), bear +11.1% (vs −0.9%).

The trial report replays the live strategy's own code (`replayLive` in `web/src/live.mts`) over the trial dates to check the live trades. To backtest V1 from the command line (Node 22 or newer), run this from `web/`:

```bash
npm install
```

```bash
node scripts/backtest.mts 30
```

V1 loses: on the 30 days before Trial 2 it made −20.3% (64 trades, 20% won). Over a year it made −88.8%.

**To redeploy** after a change, run this from `web/`, after `npx netlify login` and `npx netlify link`:

```bash
npx netlify deploy --prod
```

The saved wallet survives redeploys.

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
| `web/` | The online bot (V4-C RSI pullback on 1-hour candles): dashboard (`public/`), scheduled bot and API (`netlify/functions/`), strategy, wallet and trial report (`src/`), backtest (`scripts/backtest.mts`) |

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
