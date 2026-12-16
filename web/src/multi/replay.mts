// multi/replay.mts - V4-C on several coins with ONE shared paper wallet (being tested, NOT live).
// PAPER TRADING ONLY: a simulation on real past Binance prices.
//
// Each coin is watched with exactly the V4-C rules (1-hour candles, above EMA 200, RSI below 35 then
// back above 40; -2% stop, trailing from +3.5% at 1%). The wallet holds at most ONE trade at a time,
// across all coins, using 75% of the balance. While a trade is open, other coins' signals are ignored
// (not queued), just as the single-coin bot ignores signals while it holds a trade.
// "First signal wins": every coin's hourly candle finishes at the same moment, so when two coins signal
// on the same hour the one listed first wins (order: BTC, ETH, SOL, BNB); such ties are counted.
// The 4-hour cooldown after a losing trade applies to the whole wallet, whichever coin lost.
//
// It uses the live bot's own buy and exit functions (v3/tick.mts) and entry rule (v4/entries.mts).
// With BTC alone it must give exactly the same trades as replayV4("C", ..., 0.75): checked in
// scripts/multi_asset.mts before any multi-coin result is shown.

import { type Candle } from "../strategy.mts"
import { equity, FEE_PCT, newState, type TradeRow } from "../trader.mts"
import { INTERVAL_MS, WINDOW } from "../v2/strategy.mts"
import { buyV3, checkExitsV3 } from "../v3/tick.mts"
import { ENTRIES, ENTRY_LABELS } from "../v4/entries.mts"
import { V4_EXITS, type V4State } from "../v4/tick.mts"

const STEP_MS = 5 * 60_000

export type CoinData = { symbol: string; c1h: Candle[]; c5: Candle[] }
export type MultiTrade = TradeRow & { symbol: string }

export function replayMulti(coins: CoinData[], fromMs: number, positionFraction = 0.75) {
  const state: V4State = {
    ...newState(), strategy: "multi-v4c", cooldown_until: null, high_since_entry: null, trailing: false,
    entry: "C", params: V4_EXITS, position_fraction: positionFraction,
  }
  const symbols: string[] = [] // The coin of each row in state.trades
  let held: number | null = null // Index of the coin the open trade is in
  const close5 = coins.map((c) => new Map(c.c5.map((b) => [b.time + STEP_MS, b.close])))
  const j = coins.map(() => 0)
  const lastActed = coins.map(() => -1)
  const signalCache = coins.map(() => new Map<number, boolean>())
  const stats = { signals: coins.map(() => 0), ignored_busy: coins.map(() => 0), lost_ties: coins.map(() => 0), cooldown_skips: 0 }
  // Every moment any coin has a finished 5-minute candle, in time order
  const times = [...new Set(coins.flatMap((c) => c.c5.map((b) => b.time + STEP_MS)))].filter((t) => t >= fromMs).sort((a, b) => a - b)
  let peak = state.starting_balance, maxDd = 0, steps = 0
  const lastPrice: number[] = coins.map(() => 0)

  for (const t of times) {
    const now = new Date(t)
    // 1) The open trade's stop / trailing stop, on its own coin's price (same as runTickV4)
    let exited = false
    if (held != null) {
      const price = close5[held].get(t)
      if (price != null) {
        const n = state.trades.length
        if (checkExitsV3(state, price, now)) exited = true
        if (state.trades.length > n) symbols.push(coins[held].symbol)
        if (exited) held = null
      }
    }
    // 2) Each coin's newest finished hourly candle: act once per candle (same as runTickV4)
    const coolingDown = state.cooldown_until != null && t < state.cooldown_until
    let boughtThisStep = false
    for (let k = 0; k < coins.length; k++) {
      const price = close5[k].get(t)
      if (price == null) continue
      lastPrice[k] = price
      const c1h = coins[k].c1h
      while (j[k] < c1h.length && c1h[j[k]].time + INTERVAL_MS <= t) j[k]++
      if (j[k] < WINDOW) continue
      const newest = c1h[j[k] - 1].time
      if (newest === lastActed[k]) continue
      lastActed[k] = newest
      let sig = signalCache[k].get(j[k])
      if (sig == null) { sig = ENTRIES.C(c1h.slice(j[k] - WINDOW, j[k])); signalCache[k].set(j[k], sig) }
      if (!sig) continue
      stats.signals[k]++
      if (boughtThisStep) { stats.lost_ties[k]++; continue }
      if (exited || state.position) { stats.ignored_busy[k]++; continue }
      if (coolingDown) { stats.cooldown_skips++; continue }
      buyV3(state, price, `${coins[k].symbol} ${ENTRY_LABELS.C}`, now)
      symbols.push(coins[k].symbol)
      held = k
      boughtThisStep = true
    }
    // 3) Account value with the open trade at its coin's latest price (mark to market, after the sell fee)
    const value = state.balance + (state.position && held != null ? state.position.quantity * lastPrice[held] * (1 - FEE_PCT) : 0)
    peak = Math.max(peak, value)
    maxDd = Math.max(maxDd, (1 - value / peak) * 100)
    steps++
  }
  const trades: MultiTrade[] = state.trades.map((r, i) => ({ ...r, symbol: symbols[i] }))
  const finalPrice = held != null ? lastPrice[held] : null
  const finalEquity = equity(state, finalPrice)
  return { state, trades, steps, maxDd, finalEquity, ret: (finalEquity / state.starting_balance - 1) * 100, stats, open: held != null ? coins[held].symbol : null }
}
