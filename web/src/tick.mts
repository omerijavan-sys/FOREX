// tick.mts - one round of the bot, a port of main.run_once().
//
// PAPER TRADING ONLY. Runs every 5 minutes on Netlify (see netlify/functions/tick.mts).

import { breakoutLevels, getSignal, stopPrice, BREAKOUT_DAYS, EXIT_DAYS, type Candle } from "./strategy.mts"
import { buy, checkExits, sell, stamp, type BotState } from "./trader.mts"

// Run one round on `state` (changed in place). `running` is the dashboard's on/off switch.
// Returns a one-line note describing what happened.
export function runTick(state: BotState, running: boolean, candles: Candle[], price: number, now: Date): string {
  const holdingBefore = !!state.position

  // Safety first: an open trade's stop loss is protected even while paused
  const exitReason = checkExits(state, price, now)

  if (!running) {
    return exitReason
      ? `PAUSED, but the open trade hit its stop and was sold at $${price.toFixed(2)}`
      : `PAUSED: no new trades${holdingBefore ? " (the open trade's stop is still being watched)" : ""}`
  }

  // The trial clock starts with the first round while running (see TRIAL.md)
  if (!state.started_at) state.started_at = stamp(now)

  const signal = getSignal(candles, !!state.position)
  const newest = candles[candles.length - 1].time
  let note = `${signal}`

  // Act on a signal at most once per daily candle (so a stop-out can't be followed by a same-day re-buy)
  if (newest !== state.last_acted_candle) {
    state.last_acted_candle = newest
    if (exitReason) {
      // Just stopped out; don't jump straight back in
    } else if (signal === "BUY") {
      note = buy(state, price, `Close broke above the ${BREAKOUT_DAYS}-day high`, stopPrice(candles, price), now)
    } else if (signal === "SELL") {
      note = sell(state, price, `Close fell below the ${EXIT_DAYS}-day low`, now)
    }
  }
  if (exitReason) note = `STOP_LOSS hit: sold at $${price.toFixed(2)}`

  const [high20, low10] = breakoutLevels(candles)
  const where = state.position
    ? `holding, stop $${state.position.stop_loss.toFixed(0)}, exit below $${low10.toFixed(0)}`
    : `no position, buy above $${high20.toFixed(0)}`
  return `${note} | BTC $${price.toFixed(2)} | ${where}`
}
