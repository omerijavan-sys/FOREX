// v3/tick.mts - one round of Strategy V3 (being tested, NOT live). PAPER TRADING ONLY.
//
// V3 = V2 with different EXITS only (owner's rules, 2026-12-16):
//   Entries, unchanged from V2: 1-hour candles, price above EMA 200, EMA 9 crosses above EMA 21,
//   RSI 45-65, 25% of the balance per trade, no buys for 4 hours after a losing trade.
//   Exits:
//     - NO EMA cross-down exit, and NO fixed take profit: winners can run.
//     - Stop loss 2% below the entry.
//     - Once the price has been 2% above the entry, the stop moves up to at least break-even (the
//       entry price), and from then on trails 1.5% below the highest price seen since the entry.
//       It only ever moves up.
//
// Like V1 and V2, a round runs every 5 minutes and the price is the close of the 5-minute candle
// that just finished. The "highest price" is the highest of those 5-minute closes, which is all a
// live bot checking every 5 minutes would see.

import { type Candle } from "../strategy.mts"
import { sell, stamp, FEE_PCT, type BotState } from "../trader.mts"
import { COOLDOWN_MS, POSITION_FRACTION } from "../v2/strategy.mts"
import { cachedCheck } from "../v2/tick.mts"

export const STRATEGY_ID_V3 = "v3-v2-entries-trailing-stop-1h"
export const STOP_LOSS_PCT = 0.02 // Initial stop: 2% below the entry
export const TRAIL_START_PCT = 0.02 // Trailing starts once the price has been 2% above the entry
export const TRAIL_PCT = 0.015 // Then the stop trails 1.5% below the highest price

// The three exit settings, adjustable for parameter sweeps. Leaving them out means the values above.
export type V3Params = { stop_loss_pct: number; trail_start_pct: number; trail_pct: number }
export const V3_DEFAULTS: V3Params = { stop_loss_pct: STOP_LOSS_PCT, trail_start_pct: TRAIL_START_PCT, trail_pct: TRAIL_PCT }

export type V3State = BotState & {
  cooldown_until: number | null
  high_since_entry: number | null // Highest checked price since the open trade was bought
  trailing: boolean // Has the open trade reached +2% (so the stop is now at least break-even)?
  params?: V3Params // Exit settings; V3_DEFAULTS when missing
  position_fraction?: number // Share of the balance put into each trade; 25% (POSITION_FRACTION) when missing
}

export function buyV3(state: V3State, price: number, reason: string, now: Date): string {
  if (!(price > 0) || state.position) return "Ignored BUY"
  const spend = state.balance * (state.position_fraction ?? POSITION_FRACTION)
  if (spend < 1) return `Ignored BUY: balance too low ($${state.balance.toFixed(2)})`
  const quantity = (spend * (1 - FEE_PCT)) / price
  const stop = price * (1 - (state.params ?? V3_DEFAULTS).stop_loss_pct)
  state.balance -= spend
  state.position = { entry_price: price, quantity, cost: spend, stop_loss: stop, take_profit: null, opened_at: stamp(now) }
  state.high_since_entry = price
  state.trailing = false
  state.trades.push({
    time: stamp(now), action: "BUY", price: price.toFixed(2), quantity: quantity.toFixed(8), reason,
    pnl_usd: "", pnl_pct: "", balance_after: state.balance.toFixed(2),
  })
  return `BUY ${quantity.toFixed(6)} BTC @ $${price.toFixed(2)} ($${spend.toFixed(2)} = 25%), stop $${stop.toFixed(2)}, no target`
}

// Move the stop up if the price made a new high, then sell if the price is at or below the stop.
// Returns "STOP_LOSS" (the initial -2% stop), "TRAILING_STOP" (break-even or trailing) or null.
export function checkExitsV3(state: V3State, price: number, now: Date): string | null {
  const pos = state.position
  if (!pos) return null
  const p = state.params ?? V3_DEFAULTS
  state.high_since_entry = Math.max(state.high_since_entry ?? pos.entry_price, price)
  if (state.high_since_entry >= pos.entry_price * (1 + p.trail_start_pct)) state.trailing = true
  if (state.trailing) {
    const trail = Math.max(pos.entry_price, state.high_since_entry * (1 - p.trail_pct))
    pos.stop_loss = Math.max(pos.stop_loss, trail) // A stop only ever moves up
  }
  if (price > pos.stop_loss) return null
  const reason = state.trailing ? "TRAILING_STOP" : "STOP_LOSS"
  sell(state, price, reason, now)
  state.high_since_entry = null
  state.trailing = false
  // A losing trade (fees included) starts the 4-hour cooldown
  if (+state.trades[state.trades.length - 1].pnl_usd < 0) state.cooldown_until = now.getTime() + COOLDOWN_MS
  return reason
}

// candles = the last 600 finished 1-hour candles; price = the latest finished 5-minute close
export function runTickV3(state: V3State, running: boolean, candles: Candle[], price: number, now: Date): string {
  const exitReason = checkExitsV3(state, price, now)
  if (!running) return exitReason ? `PAUSED, sold at ${exitReason}` : "PAUSED"
  if (!state.started_at) state.started_at = stamp(now)

  const check = cachedCheck(candles)
  const newest = candles[candles.length - 1].time
  let note = "HOLD"

  if (newest !== state.last_acted_candle) {
    state.last_acted_candle = newest
    const coolingDown = state.cooldown_until != null && now.getTime() < state.cooldown_until
    // Only BUY signals matter: V3 ignores the EMA cross-down (no SELL signal exit)
    if (!exitReason && check.signal === "BUY" && !state.position) {
      note = coolingDown
        ? `BUY skipped: cooling down after a loss until ${stamp(new Date(state.cooldown_until!))}`
        : buyV3(state, price, "EMA 9 crossed above EMA 21, RSI 45-65, above EMA 200", now)
    }
  }
  if (exitReason) note = `${exitReason} hit: sold at $${price.toFixed(2)}`
  const pos = state.position
  return `${note} | BTC $${price.toFixed(2)} | ` +
    (pos ? `holding, stop $${pos.stop_loss.toFixed(0)}${state.trailing ? " (trailing)" : ""}` : `${check.above_trend ? "above" : "below"} EMA 200`)
}
