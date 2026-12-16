// tick.mts - the bot itself: runs every 5 minutes on Netlify's servers, all year,
// whether or not anyone has the dashboard open. PAPER TRADING ONLY.

import type { Config } from "@netlify/functions"
import { getStore } from "@netlify/blobs"
import { getClosedCandles, getCurrentPrice } from "../../src/binance.mts"
import { runTick } from "../../src/tick.mts"
import { newState, stamp, type BotState } from "../../src/trader.mts"

export default async () => {
  // "strong" so we always read the latest state and the latest on/off switch
  const store = getStore({ name: "bot", consistency: "strong" })
  const state = ((await store.get("state", { type: "json" })) as BotState | null) ?? newState()
  const control = ((await store.get("control", { type: "json" })) as { running?: boolean } | null) ?? {}
  const now = new Date()
  try {
    const candles = await getClosedCandles()
    // The live price; if it can't be read, fall back to the last finished daily close
    const price = await getCurrentPrice().catch(() => candles[candles.length - 1].close)
    state.last_tick_note = runTick(state, control.running === true, candles, price, now)
    state.last_error = null
  } catch (error) {
    // Binance down or similar: record it and try again in 5 minutes
    state.last_error = error instanceof Error ? error.message : String(error)
    state.last_error_at = stamp(now)
  }
  state.last_tick_at = stamp(now)
  state.saved_at = stamp(now)
  // This function is the only writer of "state" (the dashboard only writes "control")
  await store.setJSON("state", state)
  console.log(state.last_error ?? state.last_tick_note)
}

// Every 5 minutes (UTC). The strategy acts once a day; this cadence is for watching the stop loss.
export const config: Config = { schedule: "*/5 * * * *" }
