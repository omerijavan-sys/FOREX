// v2/strategy.mts - Strategy V2 (being tested, NOT live). PAPER TRADING ONLY.
//
// Changes from V1 (src/strategy.mts), as set by the owner on 2026-12-16:
//   1. 1-hour candles instead of 15-minute.
//   2. Trend filter: only BUY when the candle closed ABOVE EMA 200. Below it, no new buys at all.
//      (An open trade keeps its normal exits; it isn't force-sold when the price dips below EMA 200.)
//   3. BUY: EMA 9 crosses above EMA 21, and RSI 14 between 45 and 65 (V1: 40-65).
//   4. After a LOSING trade, no new buys for 4 hours (no revenge trading).
//   5. Each trade uses 25% of the balance (V1: 100%).
//   6. Same exits as V1: EMA 9 crosses below EMA 21, -1.5% stop loss, +3% take profit.
// Rules 4-6 live in v2/tick.mts. The EMA and RSI maths are V1's own functions.

import { ema, rsi, EMA_FAST, EMA_SLOW, type Signal } from "../strategy.mts"

export const INTERVAL = "1h"
export const INTERVAL_MS = 60 * 60_000
export const EMA_TREND = 200 // The trend filter's EMA
export const RSI_BUY_MIN = 45
export const RSI_BUY_MAX = 65
export const COOLDOWN_MS = 4 * 60 * 60_000 // 4 hours after a losing trade
export const POSITION_FRACTION = 0.25 // Put 25% of the balance into each trade
// EMA 200 needs a long history to settle: with 600 candles (25 days) the starting value's
// influence is under 0.3%. The live bot and the backtest both look at the last 600 finished candles.
export const WINDOW = 600

export type V2Check = {
  signal: Signal
  ema9: number
  ema21: number
  ema200: number
  rsi: number
  above_trend: boolean // Last close above EMA 200?
  crossed_up: boolean
  crossed_down: boolean
}

// The V2 signal for the newest finished 1-hour candle (closes = oldest first)
export function checkV2(closes: number[]): V2Check {
  const fast = ema(closes, EMA_FAST)
  const slow = ema(closes, EMA_SLOW)
  const trend = ema(closes, EMA_TREND)
  const n = closes.length - 1
  const r = rsi(closes)
  const crossedUp = fast[n - 1] <= slow[n - 1] && fast[n] > slow[n]
  const crossedDown = fast[n - 1] >= slow[n - 1] && fast[n] < slow[n]
  const aboveTrend = closes[n] > trend[n]
  let signal: Signal = "HOLD"
  if (crossedUp && r >= RSI_BUY_MIN && r <= RSI_BUY_MAX && aboveTrend) signal = "BUY"
  else if (crossedDown) signal = "SELL"
  return { signal, ema9: fast[n], ema21: slow[n], ema200: trend[n], rsi: r, above_trend: aboveTrend, crossed_up: crossedUp, crossed_down: crossedDown }
}
