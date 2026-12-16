// v2/replay.mts - replays Strategy V2 over past prices with a fresh $1000 paper wallet.
// PAPER TRADING ONLY. Mirrors V1's replay (src/report.mts): one round per finished 5-minute
// candle, through the same runTickV2 a live V2 bot would run.

import { type Candle } from "../strategy.mts"
import { equity, newState } from "../trader.mts"
import { runTickV2, STRATEGY_ID_V2, type V2State } from "./tick.mts"
import { INTERVAL_MS, WINDOW } from "./strategy.mts"

const STEP_MS = 5 * 60_000

// c1h must start at least 600 candles (25 days) before fromMs; c5 must cover fromMs onwards
export function replayV2(c1h: Candle[], c5: Candle[], fromMs: number) {
  const state: V2State = { ...newState(), strategy: STRATEGY_ID_V2, cooldown_until: null }
  let j = 0, steps = 0, lastStepMs = fromMs, lastPrice = 0
  let window: Candle[] = [], windowEnd = -1 // Reuse the same 600-candle list until a new hour finishes
  for (const bar of c5) {
    const t = bar.time + STEP_MS
    if (t < fromMs) continue
    while (j < c1h.length && c1h[j].time + INTERVAL_MS <= t) j++
    if (j < WINDOW) continue
    if (j !== windowEnd) { window = c1h.slice(j - WINDOW, j); windowEnd = j }
    runTickV2(state, true, window, bar.close, new Date(t))
    steps++; lastStepMs = t; lastPrice = bar.close
  }
  const ret = (equity(state, lastPrice || null) / state.starting_balance - 1) * 100
  return { state, steps, lastStepMs, lastPrice, ret }
}
