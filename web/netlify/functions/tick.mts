// tick.mts - the bot itself: runs every 5 minutes on Netlify's servers, all day, every day,
// whether or not anyone has the dashboard open. PAPER TRADING ONLY: no real money, no orders.
//
// Live strategy (Trial 3): V4-C, the RSI pullback on 1-hour candles, 75% of the balance per trade.
// See src/live.mts.

import type { Config } from "@netlify/functions"
import { getStore } from "@netlify/blobs"
import { getClosedCandles } from "../../src/binance.mts"
import { LIVE_STRATEGY_ID, LIVE_WINDOW, newLiveState, retireOldState, runLiveTick } from "../../src/live.mts"
import { stamp, type BotState } from "../../src/trader.mts"
import { type V4State } from "../../src/v4/tick.mts"

export default async () => {
  // "strong" so we always read the latest state and the latest on/off switch
  const store = getStore({ name: "bot", consistency: "strong" })
  const saved = (await store.get("state", { type: "json" })) as BotState | null
  const control = ((await store.get("control", { type: "json" })) as { running?: boolean } | null) ?? {}
  const now = new Date()
  let state: V4State

  try {
    // The price this round trades at: the close of the 5-minute candle that just finished
    const [bar] = await getClosedCandles("5m", 1, now.getTime())
    const candles = await getClosedCandles("1h", LIVE_WINDOW, now.getTime())

    // A wallet saved by an older strategy (V1, or the 20-day breakout) is kept as a record and a new
    // $1000 wallet starts. A trade it still holds is closed at this round's price first, so the old
    // record is complete. The new trial clock starts on this round, if the bot is running.
    if (saved && saved.strategy !== LIVE_STRATEGY_ID) {
      const { archived, fresh } = retireOldState(saved, bar.close, now)
      await store.setJSON(`archive/${saved.strategy ?? "breakout-20d"}-${stamp(now).replace(/\D/g, "")}`, archived)
      state = fresh
    } else {
      state = (saved as V4State | null) ?? newLiveState()
    }

    state.last_tick_note = runLiveTick(state, control.running === true, candles, bar.close, now)
    state.last_error = null
  } catch (error) {
    // Binance down or similar: record it and try again in 5 minutes. An old wallet is only
    // archived once both downloads worked (it needs a price to close its trade at).
    if (saved && saved.strategy !== LIVE_STRATEGY_ID) {
      saved.last_error = error instanceof Error ? error.message : String(error)
      saved.last_error_at = stamp(now)
      saved.last_tick_at = stamp(now)
      await store.setJSON("state", saved)
      console.log(saved.last_error)
      return
    }
    state = (saved as V4State | null) ?? newLiveState()
    state.last_error = error instanceof Error ? error.message : String(error)
    state.last_error_at = stamp(now)
  }
  state.last_tick_at = stamp(now)
  state.saved_at = stamp(now)
  // This function is the only writer of "state" (the dashboard only writes "control")
  await store.setJSON("state", state)
  console.log(state.last_error ?? state.last_tick_note)
}

// Every 5 minutes (UTC): watches the stop loss and trailing stop, and catches each 1-hour candle
// within 5 minutes of it finishing.
export const config: Config = { schedule: "*/5 * * * *" }
