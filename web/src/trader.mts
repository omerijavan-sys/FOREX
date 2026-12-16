// trader.mts - the fake wallet, a port of trader.py: stop loss -1.5%, take profit +3%.
//
// PAPER TRADING ONLY: no real money, no orders sent anywhere. Everything is numbers in a saved object.
// The fields match trader.py's state.json, so /api/state.json and /api/trades.csv work with trial_report.py.

export const STARTING_BALANCE = 1000
export const RISK_PER_TRADE = 0.02 // Never risk losing more than 2% of the balance on one trade
export const FEE_PCT = 0.001 // Binance charges 0.1% per trade
export const STOP_LOSS_PCT = 0.015 // Sell if the price falls 1.5% below where we bought
export const TAKE_PROFIT_PCT = 0.03 // Sell if the price rises 3% above where we bought

// Which strategy this wallet belongs to. A wallet saved by a different strategy is archived, not reused,
// so each trial's record stays separate.
export const STRATEGY_ID = "ema9-21-rsi14-15m"

export type Position = {
  entry_price: number
  quantity: number
  cost: number // Total dollars spent, fee included
  stop_loss: number
  take_profit: number | null
  opened_at: string
}

// One row of trades.csv (numbers already formatted like the Python bot writes them)
export type TradeRow = {
  time: string
  action: "BUY" | "SELL"
  price: string
  quantity: string
  reason: string
  pnl_usd: string
  pnl_pct: string
  balance_after: string
}

export type BotState = {
  strategy?: string
  starting_balance: number
  balance: number
  position: Position | null
  closed_pnls: number[]
  last_acted_candle: number | null
  started_at: string | null
  saved_at: string | null
  trades: TradeRow[]
  // Health information shown on the dashboard
  last_tick_at: string | null
  last_tick_note: string | null
  last_error: string | null
  last_error_at: string | null
}

export function newState(): BotState {
  return {
    strategy: STRATEGY_ID,
    starting_balance: STARTING_BALANCE,
    balance: STARTING_BALANCE,
    position: null,
    closed_pnls: [],
    last_acted_candle: null,
    started_at: null,
    saved_at: null,
    trades: [],
    last_tick_at: null,
    last_tick_note: null,
    last_error: null,
    last_error_at: null,
  }
}

// The time as "YYYY-MM-DD HH:MM:SS" in UTC, like the Python bot
export function stamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ")
}

// Open a paper trade with a stop 1.5% below and a target 3% above. Returns a message.
export function buy(state: BotState, price: number, reason: string, now: Date): string {
  if (!(price > 0)) return `Ignored BUY: invalid price ${price}`
  if (state.position) return "Ignored BUY: already holding a position"
  const stopPrice = price * (1 - STOP_LOSS_PCT)
  const takeProfit = price * (1 + TAKE_PROFIT_PCT)
  if (!(stopPrice > 0 && stopPrice < price)) return `Ignored BUY: stop ${stopPrice} must be below price ${price}`
  // Size the trade so falling to the stop loses 2% of the balance, but never spend more than we have.
  // With a 1.5% stop that's always the whole balance (2% / 1.5% = 133%, capped at 100%).
  const moneyAtRisk = state.balance * RISK_PER_TRADE
  const stopDistance = (price - stopPrice) / price
  const spend = Math.min(moneyAtRisk / stopDistance, state.balance)
  if (spend < 1) return `Ignored BUY: balance too low ($${state.balance.toFixed(2)})`
  const fee = spend * FEE_PCT
  const quantity = (spend - fee) / price
  state.balance -= spend
  state.position = {
    entry_price: price,
    quantity,
    cost: spend,
    stop_loss: stopPrice,
    take_profit: takeProfit,
    opened_at: stamp(now),
  }
  state.trades.push({
    time: stamp(now),
    action: "BUY",
    price: price.toFixed(2),
    quantity: quantity.toFixed(8),
    reason,
    pnl_usd: "",
    pnl_pct: "",
    balance_after: state.balance.toFixed(2),
  })
  return `BUY ${quantity.toFixed(6)} BTC @ $${price.toFixed(2)} ($${spend.toFixed(2)}), stop $${stopPrice.toFixed(2)}, target $${takeProfit.toFixed(2)}: ${reason}`
}

// Close the open paper trade
export function sell(state: BotState, price: number, reason: string, now: Date): string {
  if (!(price > 0)) return `Ignored SELL: invalid price ${price}`
  const pos = state.position
  if (!pos) return "Ignored SELL: nothing to sell"
  const proceeds = pos.quantity * price
  const cashBack = proceeds - proceeds * FEE_PCT
  const pnl = cashBack - pos.cost
  const pnlPct = (pnl / pos.cost) * 100
  state.balance += cashBack
  state.closed_pnls.push(pnl)
  state.position = null
  state.trades.push({
    time: stamp(now),
    action: "SELL",
    price: price.toFixed(2),
    quantity: pos.quantity.toFixed(8),
    reason,
    pnl_usd: pnl.toFixed(2),
    pnl_pct: pnlPct.toFixed(2),
    balance_after: state.balance.toFixed(2),
  })
  return `SELL @ $${price.toFixed(2)}, P&L ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}: ${reason}`
}

// Sell automatically if the price has reached the stop loss or the take profit.
// Returns "STOP_LOSS", "TAKE_PROFIT" or null.
export function checkExits(state: BotState, price: number, now: Date): string | null {
  const pos = state.position
  if (!pos) return null
  if (price <= pos.stop_loss) {
    sell(state, price, "STOP_LOSS", now)
    return "STOP_LOSS"
  }
  if (pos.take_profit != null && price >= pos.take_profit) {
    sell(state, price, "TAKE_PROFIT", now)
    return "TAKE_PROFIT"
  }
  return null
}

// Account value: cash plus the open trade at this price, after the sell fee
export function equity(state: BotState, price: number | null): number {
  let value = state.balance
  if (state.position) value += state.position.quantity * (price ?? state.position.entry_price) * (1 - FEE_PCT)
  return value
}
