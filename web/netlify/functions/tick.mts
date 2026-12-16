// tick.mts - the bot itself: runs every 5 minutes on Netlify's servers, all day, every day,
// whether or not anyone has the dashboard open. PAPER TRADING ONLY.

import type { Config } from "@netlify/functions"
import { getStore } from "@netlify/blobs"
import { getClosedCandles } from "../../src/binance.mts"
import { WINDOW } from "../../src/strategy.mts"
import { runTick } from "../../src/tick.mts"
import { newState, stamp, STRATEGY_ID, type BotState } from "../../src/trader.mts"

export default async () => {
  // "strong" so we always read the latest state and the latest on/off switch
  const store = getStore({ name: "bot", consistency: "strong" })
  let state = ((await store.get("state", { type: "json" })) as BotState | null) ?? newState()
  const control = ((await store.get("control", { type: "json" })) as { running?: boolean } | null) ?? {}
  const now = new Date()

  // A wallet saved by an older strategy (the 20-day breakout trial) is kept as a record, and a new
  // $1000 wallet starts. Its trial clock starts on this round, if the bot is running.
  if (state.strategy !== STRATEGY_ID) {
    await store.setJSON(`archive/${state.strategy ?? "breakout-20d"}-${stamp(now).replace(/\D/g, "")}`, state)
    state = newState()
  }

  try {
    const candles = await getClosedCandles("15m", WINDOW, now.getTime())
    // The price this round trades at: the close of the 5-minute candle that just finished
    const [bar] = await getClosedCandles("5m", 1, now.getTime())
    state.last_tick_note = runTick(state, control.running === true, candles, bar.close, now)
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

// Every 5 minutes (UTC): watches the stop loss and take profit, and catches each 15-minute candle
// within seconds of it finishing (15-minute candles finish at :00, :15, :30 and :45).
export const config: Config = { schedule: "*/5 * * * *" }
