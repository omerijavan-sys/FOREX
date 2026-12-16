// trader.mts - the fake wallet, a port of trader.py (breakout mode: custom stop, no fixed target).
//
// PAPER TRADING ONLY: no real money, no orders sent anywhere. Everything is numbers in a saved object.
// The fields match trader.py's state.json, so /api/state.json and /api/trades.csv work with trial_report.py.

export const STARTING_BALANCE = 1000
export const RISK_PER_TRADE = 0.02 // Never risk losing more than 2% of the balance on one trade
export const FEE_PCT = 0.001 // Binance charges 0.1% per trade

export type Position = {
  entry_price: number
  quantity: number
  cost: number // Total dollars spent, fee included
  stop_loss: number
  take_profit: number | null // Always null for the breakout strategy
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

// Open a paper trade. Returns a message, or null if it refused (and why, in the message).
export function buy(state: BotState, price: number, reason: string, stopPrice: number, now: Date): string {
  if (!(price > 0)) return `Ignored BUY: invalid price ${price}`
  if (state.position) return "Ignored BUY: already holding a position"
  if (!(stopPrice > 0 && stopPrice < price)) return `Ignored BUY: stop ${stopPrice} must be below price ${price}`
  // Size the trade so falling to the stop loses 2% of the balance, but never spend more than we have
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
    take_profit: null,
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
  return `BUY ${quantity.toFixed(6)} BTC @ $${price.toFixed(2)} ($${spend.toFixed(2)}), stop $${stopPrice.toFixed(2)}: ${reason}`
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

// Sell automatically if the live price has reached the stop loss. Returns "STOP_LOSS" or null.
export function checkExits(state: BotState, price: number, now: Date): string | null {
  if (!state.position) return null
  if (price <= state.position.stop_loss) {
    sell(state, price, "STOP_LOSS", now)
    return "STOP_LOSS"
  }
  return null
}

// Account value: cash plus the open trade at this price, after the sell fee
export function equity(state: BotState, price: number | null): number {
  let value = state.balance
  if (state.position) value += state.position.quantity * (price ?? state.position.entry_price) * (1 - FEE_PCT)
  return value
}
