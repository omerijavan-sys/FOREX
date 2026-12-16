// v4/replay.mts - replays a V4 entry variant over past prices with a fresh $1000 paper wallet.
// PAPER TRADING ONLY. Uses the same replay loop as V2 and V3 (v2/replay.mts).

import { type Candle } from "../strategy.mts"
import { newState } from "../trader.mts"
import { replayHourly } from "../v2/replay.mts"
import { type EntryName } from "./entries.mts"
import { runTickV4, type V4State } from "./tick.mts"

export function replayV4(entry: EntryName, c1h: Candle[], c5: Candle[], fromMs: number) {
  const state: V4State = {
    ...newState(), strategy: `v4-${entry}`, cooldown_until: null, high_since_entry: null, trailing: false, entry,
  }
  return replayHourly(c1h, c5, fromMs, state, runTickV4)
}
