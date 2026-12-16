// live.mts - the strategy the LIVE paper bot runs: V4-C at 75% position size (Trial 3, from 2026-12-16).
// PAPER TRADING ONLY: no real money, no orders sent anywhere.
//
//   Candles:  1-hour. Only buys when the newest finished candle closed above EMA 200.
//   Entry:    RSI 14 drops below 35, then crosses back above 40 ("buy the bounce").
//   Exits:    -2% stop loss; once the price has been +3.5% above the entry the stop moves to at least
//             break-even and trails 1% below the highest price. No EMA exit, no fixed target.
//   Cooldown: no buys for 4 hours after a losing trade.
//   Size:     75% of the balance per trade.
// Every round (every 5 minutes) trades at the close of the 5-minute candle that just finished.
//
// The live bot and the backtests run the same code (v4/tick.mts, through v3/tick.mts's exits).

import { type Candle } from "./strategy.mts"
import { newState, sell, stamp, type BotState } from "./trader.mts"
import { replayHourly } from "./v2/replay.mts"
import { pullbackState } from "./v4/entries.mts"
import { runTickV4, V4_EXITS, type V4State } from "./v4/tick.mts"

export const LIVE_STRATEGY_ID = "v4c-rsi-pullback-1h-75pct"
export const LIVE_POSITION_FRACTION = 0.75
export const LIVE_WINDOW = 600 // Finished 1-hour candles the bot looks at (EMA 200 needs a long history)

export function newLiveState(): V4State {
  return {
    ...newState(), strategy: LIVE_STRATEGY_ID, cooldown_until: null, high_since_entry: null, trailing: false,
    entry: "C", params: V4_EXITS, position_fraction: LIVE_POSITION_FRACTION,
  }
}

// One live round. candles = the last 600 finished 1-hour candles; price = the latest 5-minute close.
export function runLiveTick(state: V4State, running: boolean, candles: Candle[], price: number, now: Date): string {
  const note = runTickV4(state, running, candles, price, now)
  const s = pullbackState(candles)
  const where = state.position
    ? `in trade, stop $${state.position.stop_loss.toFixed(0)}${state.trailing ? " (trailing)" : ""}`
    : `RSI ${s.rsi.toFixed(1)}, ${s.state === "waiting_for_cross" ? "waiting for RSI to cross above 40" : "waiting for RSI below 35"}, ${s.above_ema200 ? "above" : "below"} EMA 200`
  return `${note} | ${where}`
}

// A wallet saved by an older strategy: if it still holds a trade, close it at this price so the old
// record is complete, then hand back the finished old wallet (to archive) and a fresh $1000 one.
export function retireOldState(old: BotState, price: number, now: Date): { archived: BotState; fresh: V4State } {
  if (old.position && price > 0) sell(old, price, "TRIAL_ENDED: closed at market when the bot switched strategy", now)
  old.last_tick_note = `Archived ${stamp(now)}: the bot switched to ${LIVE_STRATEGY_ID}`
  return { archived: old, fresh: newLiveState() }
}

// The trial report's backtest: the live strategy replayed from fromMs with a fresh $1000 wallet
export function replayLive(c1h: Candle[], c5: Candle[], fromMs: number) {
  return replayHourly(c1h, c5, fromMs, newLiveState(), runTickV4)
}
