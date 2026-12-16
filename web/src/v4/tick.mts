// v4/tick.mts - one round of a V4 test strategy (NOT live). PAPER TRADING ONLY.
//
// Same for every V4 variant: 1-hour candles; 25% of the balance per trade; 4-hour cooldown after a
// losing trade; exits from V3's own code with fixed settings: stop -2%, trailing starts at +3.5%,
// trails 1% below the highest price. Only the ENTRY differs (A, B or C, see entries.mts).

import { type Candle } from "../strategy.mts"
import { stamp } from "../trader.mts"
import { buyV3, checkExitsV3, type V3Params, type V3State } from "../v3/tick.mts"
import { ENTRIES, ENTRY_LABELS, type EntryName } from "./entries.mts"

export const V4_EXITS: V3Params = { stop_loss_pct: 0.02, trail_start_pct: 0.035, trail_pct: 0.01 }

export type V4State = V3State & { entry: EntryName }

// Each entry is worked out once per finished 1-hour candle list, not every 5 minutes
const cache = new WeakMap<Candle[], Partial<Record<EntryName, boolean>>>()
function shouldBuy(entry: EntryName, candles: Candle[]): boolean {
  let answers = cache.get(candles)
  if (!answers) { answers = {}; cache.set(candles, answers) }
  return (answers[entry] ??= ENTRIES[entry](candles))
}

// candles = the last 600 finished 1-hour candles; price = the latest finished 5-minute close
export function runTickV4(state: V4State, running: boolean, candles: Candle[], price: number, now: Date): string {
  state.params = V4_EXITS
  const exitReason = checkExitsV3(state, price, now)
  if (!running) return exitReason ? `PAUSED, sold at ${exitReason}` : "PAUSED"
  if (!state.started_at) state.started_at = stamp(now)
  let note = "HOLD"
  const newest = candles[candles.length - 1].time
  if (newest !== state.last_acted_candle) {
    state.last_acted_candle = newest
    const coolingDown = state.cooldown_until != null && now.getTime() < state.cooldown_until
    if (!exitReason && !state.position && shouldBuy(state.entry, candles)) {
      note = coolingDown ? "BUY skipped: cooling down after a loss" : buyV3(state, price, ENTRY_LABELS[state.entry], now)
    }
  }
  if (exitReason) note = `${exitReason} hit: sold at $${price.toFixed(2)}`
  return `${note} | BTC $${price.toFixed(2)}`
}
