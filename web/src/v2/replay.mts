// v2/replay.mts - replays Strategy V2 (and other 1-hour strategies) over past prices with a fresh $1000 paper wallet.
// PAPER TRADING ONLY. Mirrors V1's replay (src/report.mts): one round per finished 5-minute
// candle, through the same runTickV2 a live V2 bot would run.

import { type Candle } from "../strategy.mts"
import { equity, newState, type BotState } from "../trader.mts"
import { runTickV2, STRATEGY_ID_V2, type V2State } from "./tick.mts"
import { INTERVAL_MS, WINDOW } from "./strategy.mts"

const STEP_MS = 5 * 60_000

// c1h must start at least 600 candles (25 days) before fromMs; c5 must cover fromMs onwards
export function replayV2(c1h: Candle[], c5: Candle[], fromMs: number) {
  const state: V2State = { ...newState(), strategy: STRATEGY_ID_V2, cooldown_until: null }
  return replayHourly(c1h, c5, fromMs, state, runTickV2)
}

// The replay loop shared by every 1-hour strategy (V2, V3): one round per finished 5-minute candle,
// with the last 600 finished 1-hour candles, through the strategy's own round function.
export function replayHourly<S extends BotState>(
  c1h: Candle[], c5: Candle[], fromMs: number, state: S,
  tick: (state: S, running: boolean, candles: Candle[], price: number, now: Date) => string,
) {
  let j = 0, steps = 0, lastStepMs = fromMs, lastPrice = 0
  let window: Candle[] = [], windowEnd = -1 // Reuse the same 600-candle list until a new hour finishes
  for (const bar of c5) {
    const t = bar.time + STEP_MS
    if (t < fromMs) continue
    while (j < c1h.length && c1h[j].time + INTERVAL_MS <= t) j++
    if (j < WINDOW) continue
    if (j !== windowEnd) { window = c1h.slice(j - WINDOW, j); windowEnd = j }
    tick(state, true, window, bar.close, new Date(t))
    steps++; lastStepMs = t; lastPrice = bar.close
  }
  const ret = (equity(state, lastPrice || null) / state.starting_balance - 1) * 100
  return { state, steps, lastStepMs, lastPrice, ret }
}
