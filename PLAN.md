# Paper Trading Bot: Plan

> **Paper trading only.** Fake money, real prices. This bot never places a real order (see `CLAUDE.md`).

## What the bot does

1. Every few seconds, it gets the live **BTC/USDT** price from Binance's public API. No API key is needed.
2. It works out **EMA 9**, **EMA 21** and **RSI 14** from recent candles.
3. It decides whether to **buy**, **sell** or **wait**.
4. It "trades" with a **$1,000 fake balance**, using strict risk rules.
5. It writes every trade to **`trades.csv`**.

---

## File structure

```
FOREX/
├── CLAUDE.md          # Project rules (paper trading only)
├── PLAN.md            # This file
├── requirements.txt   # Libraries to install
├── config.py          # All settings in one place
├── market_data.py     # Gets prices and candles from Binance
├── indicators.py      # Calculates EMA and RSI
├── strategy.py        # Decides BUY / SELL / HOLD
├── risk.py            # Position size, stop loss, take profit
├── paper_broker.py    # Fake wallet: balance, open trade, P&L
├── trade_logger.py    # Writes trades to trades.csv
├── main.py            # Starts the bot and runs the loop
├── trades.csv         # Created automatically when the bot runs
└── tests/
    ├── test_indicators.py
    └── test_risk.py
```

Each file has **one job**. If something breaks, you know where to look.

---

## Libraries needed

| Library  | Why                                                  | Install  |
|----------|------------------------------------------------------|----------|
| `requests` | Calls the Binance API over HTTP                    | pip      |
| `pandas`   | Holds candle data in a table and calculates EMA/RSI | pip      |
| `pytest`   | Runs the tests                                     | pip      |
| `csv`, `time`, `datetime`, `logging` | Logging, timing, saving trades | built into Python |

`requirements.txt`:
```
requests
pandas
pytest
```

We calculate the indicators ourselves with pandas (about 10 lines), so we don't need a big library like TA-Lib. It also helps you see how they work.

---

## How each file works

### `config.py`: settings
Plain variables with no logic. You change the bot here and nowhere else.
```
SYMBOL = "BTCUSDT"
INTERVAL = "5m"          # candle size
CANDLE_LIMIT = 100       # how many candles to fetch (enough history for the indicators)
CHECK_EVERY_SECONDS = 30

STARTING_BALANCE = 1000.0
RISK_PER_TRADE = 0.02    # 2%
STOP_LOSS_PCT = 0.015    # 1.5%
TAKE_PROFIT_PCT = 0.03   # 3%
FEE_PCT = 0.001          # 0.1% Binance spot fee, so the results are realistic

EMA_FAST = 9
EMA_SLOW = 21
RSI_PERIOD = 14
RSI_OVERBOUGHT = 70
RSI_OVERSOLD = 30

TRADES_FILE = "trades.csv"
```

### `market_data.py`: gets prices
- `get_candles()` calls `GET https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=5m&limit=100`.
- It turns the response into a pandas table with columns `time, open, high, low, close, volume`.
- It **drops the last candle if it hasn't closed yet**, so a candle that is still changing can't trigger a signal.
- `get_price()` calls `GET /api/v3/ticker/price?symbol=BTCUSDT` for the live price, which is used to check the stop loss and take profit.
- If the network fails, it logs the error and returns `None`. The bot skips that round and doesn't crash.

### `indicators.py`: the maths
- `ema(closes, period)`: `closes.ewm(span=period, adjust=False).mean()`
- `rsi(closes, period=14)`: average gains vs. average losses (Wilder's method), giving a number from 0 to 100.
- `add_indicators(df)` adds the `ema9`, `ema21` and `rsi` columns to the candle table.

### `strategy.py`: the decision
`get_signal(df, has_open_position)` looks at the **last two closed candles** and returns `"BUY"`, `"SELL"` or `"HOLD"`, plus a short reason.

| Signal | Rule |
|--------|------|
| **BUY**  | No open position **and** EMA 9 crossed **above** EMA 21 (it was below on the previous candle, above now) **and** RSI < 70 (not overbought) |
| **SELL** | Open position **and** EMA 9 crossed **below** EMA 21 |
| **HOLD** | Anything else |

This is **long only**: buy, then sell. We don't short in version 1.

### `risk.py`: protecting the balance
- `stop_loss_price(entry)` = `entry × (1 − 0.015)`
- `take_profit_price(entry)` = `entry × (1 + 0.03)`
- `position_size(balance, entry)`:
  - Money at risk = `balance × 2%` = **$20** on a $1,000 balance.
  - Position value = `money at risk ÷ stop loss %` = $20 ÷ 1.5% = **$1,333**.
  - ⚠️ That is **more than the balance**. With no leverage, the position is **capped at the balance**, so it's about $1,000 minus fees. The worst case at the stop loss is then about $15 lost, which is under the 2% limit. Good.
  - Quantity of BTC = `position value ÷ entry price`.

The ratio is 1.5% risk for 3% reward (1 : 2), so the strategy only needs to win about 1 trade in 3 to break even, before fees.

### `paper_broker.py`: the fake wallet
It keeps track of:
- `balance` (USDT cash)
- `position` (the open trade, or `None`): entry price, quantity, stop loss, take profit, entry time

Methods:
- `buy(price, reason)`: works out the size with `risk.py`, takes the fee off, stores the position, and logs it.
- `sell(price, reason)`: closes the position, works out P&L after fees, adds the cash back, and logs it.
- `check_exits(price)`: if the price ≤ stop loss, it sells with the reason `"STOP_LOSS"`. If the price ≥ take profit, it sells with the reason `"TAKE_PROFIT"`.

It **never** talks to Binance's trading endpoints. It is just numbers in memory.

### `trade_logger.py`: `trades.csv`
It adds one row per action, and writes a header the first time:

```
time,action,price,quantity,reason,pnl_usd,pnl_pct,balance_after
2026-12-16 14:05:00,BUY,97250.10,0.01026,EMA9 crossed above EMA21 (RSI 55.2),,,0.00
2026-12-16 16:40:00,SELL,100167.60,0.01026,TAKE_PROFIT,28.94,2.89,1028.94
```

Times are in UTC. The `pnl_*` columns are filled in on SELL rows only.

### `main.py`: the loop
```
print banner: "PAPER TRADING - no real money"
create PaperBroker($1000)

loop forever:
    price = get_price()
    if broker has a position: broker.check_exits(price)   # stop loss / take profit first

    candles = get_candles() -> add_indicators()
    signal, reason = get_signal(candles, broker.has_position)
    if signal == BUY:  broker.buy(price, reason)
    if signal == SELL: broker.sell(price, reason)

    print a one-line status: price, EMA9, EMA21, RSI, balance, open P&L
    sleep 30 seconds

on Ctrl+C: print a summary (trades, wins, losses, total P&L) and exit cleanly
```

---

## Tests (`tests/`)
- `test_indicators.py`: checks EMA and RSI on a small, hand-made list of prices with known answers.
- `test_risk.py`: checks that the stop loss and take profit prices are right, and that the position size never exceeds the balance or risks more than 2%.

Run them with: `pytest`

---

## Build order (one step at a time)

1. `config.py` + `requirements.txt`
2. `market_data.py`: print the live BTC price ✅ (proves the connection works)
3. `indicators.py` + tests
4. `risk.py` + tests
5. `strategy.py`
6. `trade_logger.py` + `paper_broker.py`
7. `main.py`: run it and watch `trades.csv` fill up

---

## Notes and later ideas (not in version 1)
- **Binance access:** `api.binance.com` is blocked in some countries, including the US. If it doesn't load, use `api.binance.us`; it's the same API. This can be changed in `config.py`.
- **Restarts:** version 1 forgets an open position when it stops. Later, we can save the state to a `state.json`.
- **Backtesting:** run the same strategy on months of past candles to see whether it would have made money, before waiting weeks for live results.
- **Real money:** only after a long paper track record, and only with your explicit approval (see `CLAUDE.md`).
