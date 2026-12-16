// v4/entries.mts - the three entry rules compared in V4 (being tested, NOT live). PAPER TRADING ONLY.
//
// All three only buy when the newest finished 1-hour candle closed ABOVE EMA 200.
//   A) Control (V2/V3's entry): EMA 9 crosses above EMA 21, RSI 14 between 45 and 65.
//   B) Breakout: the close is above the highest high of the previous 20 hours, and RSI 14 is below 70.
//   C) Pullback: RSI 14 fell below 35, then crosses back above 40 on the newest candle: buy the bounce.
// Each function looks at the last 600 finished 1-hour candles (oldest first) and answers
// "buy on this candle?". The EMA and RSI maths are V1's own (src/strategy.mts).

import { ema, RSI_PERIOD, type Candle } from "../strategy.mts"
import { checkV2, EMA_TREND } from "../v2/strategy.mts"

export type EntryName = "A" | "B" | "C"
export const ENTRY_LABELS: Record<EntryName, string> = {
  A: "A) EMA 9/21 cross + RSI 45-65 (control)",
  B: "B) 20-hour breakout + RSI < 70",
  C: "C) RSI pullback: below 35, then back above 40",
}

export const BREAKOUT_HOURS = 20
export const BREAKOUT_RSI_MAX = 70
export const PULLBACK_RSI_LOW = 35
export const PULLBACK_RSI_TRIGGER = 40

// RSI 14 for every candle, Wilder's method: the same numbers as rsi() in src/strategy.mts gives
// for the newest candle (that function only returns the last value). Values before the first
// full 14 changes are NaN.
export function rsiSeries(closes: number[], period = RSI_PERIOD): number[] {
  const out = new Array(closes.length).fill(NaN)
  let avgGain = 0, avgLoss = 0
  for (let i = 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1]
    const gain = Math.max(change, 0), loss = Math.max(-change, 0)
    if (i <= period) {
      avgGain += gain / period; avgLoss += loss / period
      if (i < period) continue
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period
      avgLoss = (avgLoss * (period - 1) + loss) / period
    }
    out[i] = avgGain === 0 && avgLoss === 0 ? 50 : avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)
  }
  return out
}

function aboveTrend(closes: number[]): boolean {
  return closes[closes.length - 1] > ema(closes, EMA_TREND)[closes.length - 1]
}

export const ENTRIES: Record<EntryName, (candles: Candle[]) => boolean> = {
  A: (candles) => checkV2(candles.map((c) => c.close)).signal === "BUY",

  B: (candles) => {
    const closes = candles.map((c) => c.close)
    const n = candles.length - 1
    const highest = Math.max(...candles.slice(n - BREAKOUT_HOURS, n).map((c) => c.high)) // previous 20, not the newest
    const r = rsiSeries(closes)[n]
    return closes[n] > highest && r < BREAKOUT_RSI_MAX && aboveTrend(closes)
  },

  C: (candles) => {
    const closes = candles.map((c) => c.close)
    const r = rsiSeries(closes)
    const n = closes.length - 1
    // The bounce: RSI crosses back above 40 on the newest candle
    if (!(r[n - 1] <= PULLBACK_RSI_TRIGGER && r[n] > PULLBACK_RSI_TRIGGER)) return false
    // ...after dipping below 35 during this stretch at or below 40
    let k = n - 1, dippedLow = false
    while (k >= 0 && r[k] <= PULLBACK_RSI_TRIGGER) { if (r[k] < PULLBACK_RSI_LOW) dippedLow = true; k-- }
    return dippedLow && aboveTrend(closes)
  },
}

// For the dashboard: where the pullback entry (C) stands on the newest finished 1-hour candle.
//   "waiting_for_dip":   RSI hasn't been below 35 in the current stretch (or is above 40)
//   "waiting_for_cross": RSI has been below 35 and is still at or below 40; a cross above 40 buys,
//                        if the price is above EMA 200 at that moment
export function pullbackState(candles: Candle[]) {
  const closes = candles.map((c) => c.close)
  const r = rsiSeries(closes)
  const n = closes.length - 1
  const trend = ema(closes, EMA_TREND)[n]
  let k = n, lowest = Infinity
  while (k >= 0 && r[k] <= PULLBACK_RSI_TRIGGER) { lowest = Math.min(lowest, r[k]); k-- }
  const armed = r[n] <= PULLBACK_RSI_TRIGGER && lowest < PULLBACK_RSI_LOW
  return {
    close: closes[n],
    ema200: trend,
    above_ema200: closes[n] > trend,
    rsi: r[n],
    rsi_lowest_in_dip: Number.isFinite(lowest) ? lowest : null,
    state: armed ? "waiting_for_cross" : "waiting_for_dip",
    buy_signal: ENTRIES.C(candles),
  }
}
