// strategy.mts - EMA 9/21 crossover + RSI 14 on 15-minute candles (the original PLAN.md strategy).
//
// PAPER TRADING ONLY: this file just returns a word. It never places an order.
//
// Rules:
//   BUY  -> EMA 9 crosses ABOVE EMA 21 on the newest finished candle, AND RSI 14 is between 40 and 65
//   SELL -> EMA 9 crosses BELOW EMA 21 on the newest finished candle
//   HOLD -> anything else
// The stop loss (-1.5%) and take profit (+3%) are handled by the wallet in trader.mts.
//
// The EMA and RSI maths are the same as ema_strategy.py (EMA seeded with the first price,
// RSI with Wilder's smoothing), so both always give the same numbers.

export type Candle = { time: number; open: number; high: number; low: number; close: number }
export type Signal = "BUY" | "SELL" | "HOLD"

export const INTERVAL = "15m" // Candle size the strategy looks at
export const INTERVAL_MS = 15 * 60_000
export const EMA_FAST = 9 // Short EMA: reacts quickly to price changes
export const EMA_SLOW = 21 // Long EMA: reacts slowly and shows the bigger trend
export const RSI_PERIOD = 14 // How many price changes RSI looks back over
export const RSI_BUY_MIN = 40 // Don't buy if RSI is below this (momentum too weak)
export const RSI_BUY_MAX = 65 // Don't buy if RSI is above this (price already ran up a lot)
export const WINDOW = 100 // The live bot and the backtest both look at the last 100 finished candles
export const MIN_CANDLES = EMA_SLOW + 1

// EMA value for every price (the first EMA value is the first price)
export function ema(prices: number[], period: number): number[] {
  const k = 2 / (period + 1)
  const out = [prices[0]]
  for (let i = 1; i < prices.length; i++) out.push(prices[i] * k + out[i - 1] * (1 - k))
  return out
}

// The newest RSI (0-100), Wilder's method
export function rsi(prices: number[], period = RSI_PERIOD): number {
  const changes = prices.slice(1).map((p, i) => p - prices[i])
  const gains = changes.map((c) => Math.max(c, 0))
  const losses = changes.map((c) => Math.max(-c, 0))
  let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period
  for (let i = period; i < changes.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period
  }
  if (avgGain === 0 && avgLoss === 0) return 50
  if (avgLoss === 0) return 100
  return 100 - 100 / (1 + avgGain / avgLoss)
}

export type Indicators = {
  ema9: number
  ema21: number
  prevEma9: number
  prevEma21: number
  rsi: number
  crossedUp: boolean
  crossedDown: boolean
}

export function indicators(closes: number[]): Indicators {
  const fast = ema(closes, EMA_FAST)
  const slow = ema(closes, EMA_SLOW)
  const n = closes.length - 1
  return {
    ema9: fast[n],
    ema21: slow[n],
    prevEma9: fast[n - 1],
    prevEma21: slow[n - 1],
    rsi: rsi(closes),
    crossedUp: fast[n - 1] <= slow[n - 1] && fast[n] > slow[n],
    crossedDown: fast[n - 1] >= slow[n - 1] && fast[n] < slow[n],
  }
}

// "BUY", "SELL" or "HOLD" for the newest finished candle (closes = oldest first)
export function getSignal(closes: number[]): Signal {
  if (closes.length < MIN_CANDLES) return "HOLD"
  const ind = indicators(closes)
  if (ind.crossedUp && ind.rsi >= RSI_BUY_MIN && ind.rsi <= RSI_BUY_MAX) return "BUY"
  if (ind.crossedDown) return "SELL"
  return "HOLD"
}

// The next candle's close at which EMA 9 and EMA 21 would be exactly equal.
// A close above it puts EMA 9 above EMA 21; a close below it puts EMA 9 below.
// (From: newEMA = oldEMA + k * (close - oldEMA), solved for the close where both new EMAs match.)
export function crossPrice(ema9: number, ema21: number): number {
  const k9 = 2 / (EMA_FAST + 1)
  const k21 = 2 / (EMA_SLOW + 1)
  return (ema21 * (1 - k21) - ema9 * (1 - k9)) / (k9 - k21)
}

// What the dashboard shows under "How close are we to a signal?"
export function signalCheck(closes: number[], holding: boolean) {
  const ind = indicators(closes)
  const cross = crossPrice(ind.ema9, ind.ema21)
  return {
    ema9: ind.ema9,
    ema21: ind.ema21,
    gap_pct: ((ind.ema9 - ind.ema21) / ind.ema21) * 100, // + means EMA 9 is above EMA 21
    rsi: ind.rsi,
    rsi_ok: ind.rsi >= RSI_BUY_MIN && ind.rsi <= RSI_BUY_MAX,
    cross_price: cross, // Next close needed to flip EMA 9 to the other side of EMA 21
    ema9_above: ind.ema9 > ind.ema21,
    signal: getSignal(closes),
    holding,
  }
}
