// v3/replay.mts - replays Strategy V3 over past prices with a fresh $1000 paper wallet.
// PAPER TRADING ONLY. Uses the same replay loop as V2 (v2/replay.mts).

import { type Candle } from "../strategy.mts"
import { newState } from "../trader.mts"
import { replayHourly } from "../v2/replay.mts"
import { runTickV3, STRATEGY_ID_V3, type V3Params, type V3State } from "./tick.mts"

// params: the exit settings to test (V3's own values when left out)
// positionFraction: share of the balance per trade (25% when left out)
export function replayV3(c1h: Candle[], c5: Candle[], fromMs: number, params?: V3Params, positionFraction?: number) {
  const state: V3State = {
    ...newState(), strategy: STRATEGY_ID_V3, cooldown_until: null, high_since_entry: null, trailing: false, params,
    position_fraction: positionFraction,
  }
  return replayHourly(c1h, c5, fromMs, state, runTickV3)
}
