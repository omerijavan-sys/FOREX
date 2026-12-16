// v2/tick.mts - one round of Strategy V2 (being tested, NOT live). PAPER TRADING ONLY.
//
// Same structure as V1's round (src/tick.mts): every 5 minutes, price = the close of the 5-minute
// candle that just finished; stop loss and take profit checked every round; the signal acted on at
// most once per finished 1-hour candle. Added for V2: 25% position size and a 4-hour cooldown
// after a losing trade.

import { type Candle } from "../strategy.mts"
import { checkExits, sell, stamp, FEE_PCT, STOP_LOSS_PCT, TAKE_PROFIT_PCT, type BotState } from "../trader.mts"
import { checkV2, COOLDOWN_MS, POSITION_FRACTION } from "./strategy.mts"

export const STRATEGY_ID_V2 = "v2-ema9-21-rsi45-65-ema200-1h"

// The V2 signal only changes when a new 1-hour candle finishes, but a round runs every 5 minutes.
// So the signal is worked out once per candle list and remembered (this matters for long backtests,
// which run ~105,000 rounds a year; the answer is exactly the same either way).
const checkCache = new WeakMap<Candle[], ReturnType<typeof checkV2>>()
export function cachedCheck(candles: Candle[]) {
  let check = checkCache.get(candles)
  if (!check) { check = checkV2(candles.map((c) => c.close)); checkCache.set(candles, check) }
  return check
}

// V2's wallet is V1's, plus when the cooldown ends (ms since 1970, or null)
export type V2State = BotState & { cooldown_until: number | null }

// Open a trade with 25% of the balance, stop -1.5%, target +3%
function buyV2(state: V2State, price: number, reason: string, now: Date): string {
  if (!(price > 0) || state.position) return "Ignored BUY"
  const spend = state.balance * POSITION_FRACTION
  if (spend < 1) return `Ignored BUY: balance too low ($${state.balance.toFixed(2)})`
  const quantity = (spend * (1 - FEE_PCT)) / price
  const stop = price * (1 - STOP_LOSS_PCT)
  const target = price * (1 + TAKE_PROFIT_PCT)
  state.balance -= spend
  state.position = { entry_price: price, quantity, cost: spend, stop_loss: stop, take_profit: target, opened_at: stamp(now) }
  state.trades.push({
    time: stamp(now), action: "BUY", price: price.toFixed(2), quantity: quantity.toFixed(8), reason,
    pnl_usd: "", pnl_pct: "", balance_after: state.balance.toFixed(2),
  })
  return `BUY ${quantity.toFixed(6)} BTC @ $${price.toFixed(2)} ($${spend.toFixed(2)} = 25%), stop $${stop.toFixed(2)}, target $${target.toFixed(2)}`
}

// After a sale: if it lost money, start the 4-hour cooldown
function afterSale(state: V2State, now: Date) {
  const last = state.trades[state.trades.length - 1]
  if (last && last.action === "SELL" && +last.pnl_usd < 0) state.cooldown_until = now.getTime() + COOLDOWN_MS
}

// candles = the last 600 finished 1-hour candles; price = the latest finished 5-minute close
export function runTickV2(state: V2State, running: boolean, candles: Candle[], price: number, now: Date): string {
  const exitReason = checkExits(state, price, now)
  if (exitReason) afterSale(state, now)
  if (!running) return exitReason ? `PAUSED, sold at ${exitReason}` : "PAUSED"
  if (!state.started_at) state.started_at = stamp(now)

  const check = cachedCheck(candles)
  const newest = candles[candles.length - 1].time
  let note: string = check.signal === "BUY" && state.position ? "HOLD" : check.signal === "SELL" && !state.position ? "HOLD" : check.signal

  if (newest !== state.last_acted_candle) {
    state.last_acted_candle = newest
    const coolingDown = state.cooldown_until != null && now.getTime() < state.cooldown_until
    if (exitReason) {
      // Just sold this round; don't jump straight back in
    } else if (check.signal === "BUY" && !state.position) {
      note = coolingDown
        ? `BUY skipped: cooling down after a loss until ${stamp(new Date(state.cooldown_until!))}`
        : buyV2(state, price, "EMA 9 crossed above EMA 21, RSI 45-65, above EMA 200", now)
    } else if (check.signal === "SELL" && state.position) {
      note = sell(state, price, "EMA 9 crossed below EMA 21", now)
      afterSale(state, now)
    }
  }
  if (exitReason) note = `${exitReason} hit: sold at $${price.toFixed(2)}`
  return `${note} | BTC $${price.toFixed(2)} | ${check.above_trend ? "above" : "below"} EMA 200 ($${check.ema200.toFixed(0)}), RSI ${check.rsi.toFixed(1)}`
}
