// tick.mts - one round of the bot. PAPER TRADING ONLY.
//
// Runs every 5 minutes on Netlify (see netlify/functions/tick.mts). Each round:
//   1. Takes the price = the close of the 5-minute candle that just finished.
//   2. Sells the open trade if that price hit the stop loss (-1.5%) or take profit (+3%).
//      This happens even while paused, so an open trade is always protected.
//   3. When a new 15-minute candle has finished, checks the EMA/RSI signal and buys or sells.
//      It acts at most once per 15-minute candle.
//
// The backtest (report.mts) calls this same function on past candles, so live and backtest follow
// exactly the same rules.

import { getSignal, indicators, crossPrice, type Candle } from "./strategy.mts"
import { buy, checkExits, sell, stamp, type BotState } from "./trader.mts"

// Run one round on `state` (changed in place). `running` is the dashboard's on/off switch.
// candles = the last 100 finished 15-minute candles; price = the latest finished 5-minute close.
// Returns a one-line note describing what happened.
export function runTick(state: BotState, running: boolean, candles: Candle[], price: number, now: Date): string {
  const holdingBefore = !!state.position

  // Safety first: an open trade's stop loss and take profit are watched even while paused
  const exitReason = checkExits(state, price, now)

  if (!running) {
    return exitReason
      ? `PAUSED, but the open trade hit its ${exitReason === "STOP_LOSS" ? "stop" : "target"} and was sold at $${price.toFixed(2)}`
      : `PAUSED: no new trades${holdingBefore ? " (the open trade's stop and target are still watched)" : ""}`
  }

  // The trial clock starts with the first round while running (see TRIAL.md)
  if (!state.started_at) state.started_at = stamp(now)

  const closes = candles.map((c) => c.close)
  const signal = getSignal(closes)
  const newest = candles[candles.length - 1].time
  // A BUY while holding, or a SELL with nothing to sell, means nothing: show it as HOLD
  let note: string = (signal === "BUY" && state.position) || (signal === "SELL" && !state.position) ? "HOLD" : signal

  // Act on a signal at most once per 15-minute candle (so a stop-out can't be followed by an instant re-buy)
  if (newest !== state.last_acted_candle) {
    state.last_acted_candle = newest
    if (exitReason) {
      // Just sold at the stop or target this round; don't jump straight back in
    } else if (signal === "BUY" && !state.position) {
      note = buy(state, price, "EMA 9 crossed above EMA 21, RSI 40-65", now)
    } else if (signal === "SELL" && state.position) {
      note = sell(state, price, "EMA 9 crossed below EMA 21", now)
    }
  }
  if (exitReason) note = `${exitReason} hit: sold at $${price.toFixed(2)}`

  const ind = indicators(closes)
  const cross = crossPrice(ind.ema9, ind.ema21)
  const where = state.position
    ? `holding, stop $${state.position.stop_loss.toFixed(0)}, target $${state.position.take_profit?.toFixed(0)}`
    : `no position, EMA9 ${ind.ema9 > ind.ema21 ? "above" : "below"} EMA21 (flips at ~$${cross.toFixed(0)}), RSI ${ind.rsi.toFixed(1)}`
  return `${note} | BTC $${price.toFixed(2)} | ${where}`
}
