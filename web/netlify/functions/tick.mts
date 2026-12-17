// tick.mts - the bot itself: runs every 5 minutes on Netlify's servers, all day, every day,
// whether or not anyone has the dashboard open. PAPER TRADING ONLY: no real money, no orders.
//
// Live strategy (Trial 3): V4-C, the RSI pullback on 1-hour candles, 75% of the balance per trade.
// See src/live.mts. Monitoring (src/monitor.mts) only records and reports; it never decides a trade.

import type { Config } from "@netlify/functions"
import { getStore } from "@netlify/blobs"
import { getClosedCandles } from "../../src/binance.mts"
import { LIVE_STRATEGY_ID, LIVE_WINDOW, newLiveState, retireOldState, runLiveTick } from "../../src/live.mts"
import { alertTrades, dailySummary, dailyText, pruneErrors, recordError, sendAlert, weeklyDue, weeklyReportText, type LiveState } from "../../src/monitor.mts"
import { stamp, type BotState } from "../../src/trader.mts"

const STEP_MS = 5 * 60_000

export default async () => {
  // "strong" so we always read the latest state and the latest on/off switch
  const store = getStore({ name: "bot", consistency: "strong" })
  const saved = (await store.get("state", { type: "json" })) as BotState | null
  const control = ((await store.get("control", { type: "json" })) as { running?: boolean } | null) ?? {}
  const now = new Date()
  // Telegram settings come from Netlify environment variables, never from the code
  const telegram = { token: Netlify.env.get("TELEGRAM_BOT_TOKEN") || undefined, chatId: Netlify.env.get("TELEGRAM_CHAT_ID") || undefined }
  let state: LiveState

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
      state = (saved as LiveState | null) ?? newLiveState()
    }

    // The trading round itself (unchanged strategy)
    const before = state.trades.length
    state.last_tick_note = runLiveTick(state, control.running === true, candles, bar.close, now)
    state.last_error = null
    state.last_price = bar.close
    state.last_price_at = stamp(new Date(bar.time + STEP_MS))

    // Monitoring: an alert for each new trade, and one summary per UTC day. It has its own error
    // handling, so a monitoring problem can never undo this round's trade.
    try {
      await alertTrades(state, state.trades.slice(before), telegram, now)
      const daily = dailySummary(state, candles, bar.close, now)
      if (daily) console.log(dailyText(daily))
      // Weekly report: once per Sunday, from the first round after 18:00 EAT (15:00 UTC)
      const week = weeklyDue(state, now)
      if (week) {
        const r = await sendAlert(weeklyReportText(state, candles, bar.close, now.getTime(), control.running === true), telegram)
        if (r.sent || !telegram.token || !telegram.chatId) {
          state.weekly_sent_for = week // Sent (or only logged, when Telegram isn't set up): never again this Sunday
        } else {
          // Telegram failed: try again next round, at most 3 times this Sunday
          const count = state.weekly_failures?.for === week ? state.weekly_failures.count + 1 : 1
          state.weekly_failures = { for: week, count }
          recordError(state, stamp(now), `Weekly report not sent (try ${count} of 3): ${r.error}`)
        }
      }
    } catch (error) {
      const message = `Monitoring: ${error instanceof Error ? error.message : String(error)}`
      console.log(message)
      recordError(state, stamp(now), message)
    }
  } catch (error) {
    // Binance down or similar: record it and try again in 5 minutes. An old wallet is only
    // archived once both downloads worked (it needs a price to close its trade at).
    const message = error instanceof Error ? error.message : String(error)
    if (saved && saved.strategy !== LIVE_STRATEGY_ID) {
      saved.last_error = message
      saved.last_error_at = stamp(now)
      saved.last_tick_at = stamp(now)
      await store.setJSON("state", saved)
      console.log(message)
      return
    }
    state = (saved as LiveState | null) ?? newLiveState()
    state.last_error = message
    state.last_error_at = stamp(now)
    recordError(state, stamp(now), message)
  }
  pruneErrors(state, now.getTime())
  state.last_tick_at = stamp(now)
  state.saved_at = stamp(now)
  // This function is the only writer of "state" (the dashboard only writes "control")
  await store.setJSON("state", state)
  console.log(state.last_error ?? state.last_tick_note)
}

// Every 5 minutes (UTC): watches the stop loss and trailing stop, and catches each 1-hour candle
// within 5 minutes of it finishing.
export const config: Config = { schedule: "*/5 * * * *" }
