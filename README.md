# Prime Trader: BTC/USDT paper trading bot

> **PAPER MODE ONLY.** Fake money, real prices. This bot never places a real order and needs no API key.

Every 60 seconds the bot:
1. Gets the live BTC/USDT price and the last 100 **1-hour** candles from Binance's public API.
2. Checks the open trade's stop loss and take profit against the **live** price.
3. When a new hourly candle has finished, checks an **EMA 9 / EMA 21 crossover + RSI 14** strategy, and makes a pretend trade with a **$1,000 fake balance** if there's a signal. It acts at most once per candle.
4. Prints a status line and saves every trade to `trades.csv`.

Why 1-hour candles? The backtest showed the same strategy on 1-minute candles lost about 88% in 30 days, mostly to fees from more than 1,000 trades.

## How to run it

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
Starting balance: $1,000.00 | 1h candles | price check every 60s
Press Ctrl+C to stop.

2026-12-16 14:05:00 UTC | BTC $97,250.10 | RSI  52.3 | HOLD | balance $1,000.00 | no position
```

**4. Stop it** with **Ctrl+C**. It prints a summary of the session: trades, wins, losses and total profit or loss.

**Check just the price connection:**

```bash
python data.py
```

**Test the strategy on the last 30 days of real prices:**

```bash
python backtest.py
```

Add a number of days to test a longer period, for example a full year:

```bash
python backtest.py 365
```

It prints the final balance, number of trades, win rate, biggest loss, max drawdown, and a comparison with simply buying and holding BTC. Trades go to `backtest_trades.csv`. To test another candle size, change `INTERVAL` at the top of `backtest.py` (for example `"4h"`; the live bot uses `"1h"`).

## Trading rules

| Rule | Value |
|------|-------|
| Buy | EMA 9 crosses **above** EMA 21 **and** RSI is between 40 and 65 |
| Sell | RSI **above 70**, **or** EMA 9 crosses **below** EMA 21 |
| Stop loss | −1.5% from the buy price (automatic) |
| Take profit | +3% from the buy price (automatic) |
| Risk per trade | at most 2% of the balance |
| Positions | one at a time, buy then sell (no shorting) |
| Fees | 0.1% per buy and per sell, like Binance |

## The files

| File | What it does |
|------|--------------|
| `main.py` | Starts the bot, runs the 60-second loop and handles Ctrl+C |
| `data.py` | Gets hourly candles and the live price from Binance, and retries if the internet fails |
| `strategy.py` | Calculates EMA and RSI, and returns BUY / SELL / HOLD |
| `trader.py` | The fake wallet: balance, stop loss, take profit and the `trades.csv` log |
| `backtest.py` | Replays the last 30 days of real prices through the same strategy and trader, then prints the results |
| `experiments.py` | Compares strategy variations fairly: picks the best on the older half of the period, then scores it on the newer half. Run `python experiments.py 1095` for 3 years |
| `trend_test.py` | Tests two slow daily trend-following strategies (200-day trend, 20-day breakout) over about 6 years |
| `trades.csv` | Your trade history, created on the first trade (open it in Excel or Google Sheets) |
| `PLAN.md` | The original design plan |
| `CLAUDE.md` | Project rule: paper trading only |

## Troubleshooting

- **`... is blocked in your country (451). Switching to https://api.binance.us`**: this is normal and needs no action. The main Binance API isn't available in some countries (for example, the US), so the bot switches to Binance US by itself. Prices there can differ slightly from the main Binance site.
- **`Both Binance and Binance US block your country (451)`**: neither API is available where you are, so the bot needs a different price source.
- **`No connection to Binance`**: check your internet. The bot keeps retrying every 5 seconds by itself.
- **`ModuleNotFoundError: No module named 'requests'`**: run `pip install -r requirements.txt`.
- **No trades for a long time**: that's normal. Crossovers with RSI in the 40–65 range don't happen often.

## Good to know

- Signals come from **finished** 1-hour candles, so a new signal can appear at most once an hour. Expect hours or days between trades.
- Stop loss and take profit are checked against the live price every 60 seconds. In a very fast crash, the price can fall past the stop between two checks, so a loss can be bigger than 1.5%.
- If you stop the bot while a trade is open, that trade is **forgotten**; it isn't saved for next time. The summary shows it so you know.
- `trades.csv` keeps growing across runs. Delete it to start a fresh history.
- **No real money** until the paper results prove the strategy works over a long period. See `CLAUDE.md`.
