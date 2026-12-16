// backtest.mts - runs V1 (the live strategy until 2026-12-16) over past prices and summarises the result.
// PAPER TRADING ONLY: a simulation on real past Binance prices, no orders.
//
// It doesn't have its own copy of the strategy: it calls replay() in report.mts, which feeds past
// candles through the same runTick() the live bot runs every 5 minutes. So the backtest can't drift
// away from the live bot.

import { getCandlesRange } from "./binance.mts"
import { INTERVAL_MS, WINDOW, type Candle } from "./strategy.mts"
import { replay } from "./report.mts"
import { FEE_PCT, type BotState } from "./trader.mts"
import { replayV2 } from "./v2/replay.mts"
import { replayV3 } from "./v3/replay.mts"
import { INTERVAL_MS as INTERVAL_MS_V2, WINDOW as WINDOW_V2 } from "./v2/strategy.mts"

const STEP_MS = 5 * 60_000
const DAY_MS = 86_400_000

// One finished trade: the buy and the sell that closed it
export type RoundTrip = {
  bought_at: string
  buy_price: number
  sold_at: string
  sell_price: number
  exit: string // TAKE_PROFIT, STOP_LOSS or EMA_CROSS_DOWN
  pnl_usd: number
  pnl_pct: number
  balance_after: number
}

export type BacktestResult = {
  days: number
  from: string
  to: string
  starting_balance: number
  final_balance: number // Cash plus any open trade at the last price, after the sell fee
  return_pct: number
  btc_change_pct: number // What simply holding BTC did over the same period
  total_trades: number // Closed trades (buy + sell)
  wins: number
  win_rate_pct: number
  best_trade: RoundTrip | null
  worst_trade: RoundTrip | null
  avg_win_pct: number | null // Average winning trade, % of the money in that trade
  avg_loss_pct: number | null // Average losing trade, % of the money in that trade (negative)
  exits: { take_profit: number; stop_loss: number; ema_cross_down: number; trailing_stop: number }
  fees_usd: number
  max_drawdown_pct: number
  open_trade: { bought_at: string; buy_price: number } | null
  last_trades: RoundTrip[] // Newest first, up to 10
  verdict: "LOST MONEY" | "MADE MONEY" | "BROKE EVEN"
  summary: string
}

const EXIT_NAMES: Record<string, string> = { TAKE_PROFIT: "TAKE_PROFIT", STOP_LOSS: "STOP_LOSS", TRAILING_STOP: "TRAILING_STOP" }

// What any replay returns (V1's replay in report.mts, V2's in v2/replay.mts)
type Replayed = { state: BotState; lastStepMs: number; lastPrice: number; ret: number }

// V1 (live until 2026-12-16, now retired) over the last `days` days
export async function runBacktest(days: number, nowMs = Date.now()): Promise<BacktestResult> {
  const from = Math.floor((nowMs - days * DAY_MS) / STEP_MS) * STEP_MS
  const [c15, c5] = await Promise.all([
    getCandlesRange("15m", from - (WINDOW + 2) * INTERVAL_MS, nowMs),
    getCandlesRange("5m", from - STEP_MS, nowMs),
  ])
  return summarize(replay(c15, c5, from), c5, from, days, "This strategy")
}

// V1 and V2 side by side: same days, same 5-minute prices, same $1000 start, same scoring
export async function compareV1V2(days: number, nowMs = Date.now()) {
  const from = Math.floor((nowMs - days * DAY_MS) / STEP_MS) * STEP_MS
  const [c15, c1h, c5] = await Promise.all([
    getCandlesRange("15m", from - (WINDOW + 2) * INTERVAL_MS, nowMs),
    getCandlesRange("1h", from - (WINDOW_V2 + 2) * INTERVAL_MS_V2, nowMs),
    getCandlesRange("5m", from - STEP_MS, nowMs),
  ])
  return {
    v1: summarize(replay(c15, c5, from), c5, from, days, "V1"),
    v2: summarize(replayV2(c1h, c5, from), c5, from, days, "V2"),
  }
}

// V2 and V3 side by side (same entries, different exits): same days, prices, start and scoring
export async function compareV2V3(days: number, nowMs = Date.now()) {
  const from = Math.floor((nowMs - days * DAY_MS) / STEP_MS) * STEP_MS
  const [c1h, c5] = await Promise.all([
    getCandlesRange("1h", from - (WINDOW_V2 + 2) * INTERVAL_MS_V2, nowMs),
    getCandlesRange("5m", from - STEP_MS, nowMs),
  ])
  return {
    v2: summarize(replayV2(c1h, c5, from), c5, from, days, "V2"),
    v3: summarize(replayV3(c1h, c5, from), c5, from, days, "V3"),
  }
}

// Turn a replay into the numbers and the honest summary the page shows
export function summarize(r: Replayed, c5: Candle[], from: number, days: number, name: string): BacktestResult {
  const start = r.state.starting_balance

  // Pair each SELL with the BUY before it
  const trips: RoundTrip[] = []
  let lastBuy: { time: string; price: number } | null = null
  let fees = 0
  for (const t of r.state.trades) {
    // Buy fee: 0.1% of the money spent (quantity was bought with what was left after it). Sell fee: 0.1% of the proceeds.
    const value = +t.price * +t.quantity
    fees += t.action === "BUY" ? (value / (1 - FEE_PCT)) * FEE_PCT : value * FEE_PCT
    if (t.action === "BUY") lastBuy = { time: t.time, price: +t.price }
    else if (lastBuy) {
      trips.push({
        bought_at: lastBuy.time,
        buy_price: lastBuy.price,
        sold_at: t.time,
        sell_price: +t.price,
        exit: EXIT_NAMES[t.reason] ?? "EMA_CROSS_DOWN",
        pnl_usd: +t.pnl_usd,
        pnl_pct: +t.pnl_pct,
        balance_after: +t.balance_after,
      })
      lastBuy = null
    }
  }

  const final = start * (1 + r.ret / 100)
  const wins = trips.filter((t) => t.pnl_usd > 0).length
  const winRate = trips.length ? (wins / trips.length) * 100 : 0
  const byPnl = [...trips].sort((a, b) => a.pnl_usd - b.pnl_usd)
  let peak = start, maxDd = 0
  for (const t of trips) { peak = Math.max(peak, t.balance_after); maxDd = Math.max(maxDd, (1 - t.balance_after / peak) * 100) }
  const firstPrice = c5.find((c) => c.time + STEP_MS >= from)?.close ?? r.lastPrice
  const btc = (r.lastPrice / firstPrice - 1) * 100
  const count = (exit: string) => trips.filter((t) => t.exit === exit).length

  // An honest one-paragraph summary
  const ret = r.ret
  const verdict = ret < -0.05 ? "LOST MONEY" : ret > 0.05 ? "MADE MONEY" : "BROKE EVEN"
  const money = (n: number) => `$${n.toFixed(2)}`
  let summary: string
  if (verdict === "LOST MONEY") {
    summary = `${name} LOST money: ${money(start)} became ${money(final)} (${ret.toFixed(1)}%) over the last ${days} days. ` +
      `Only ${wins} of ${trips.length} trades won (${winRate.toFixed(0)}%), and fees took ${money(fees)}. ` +
      (btc < ret
        ? `BTC itself fell ${Math.abs(btc).toFixed(1)}%, so it lost less than just holding BTC, but it still lost.`
        : `Just holding BTC would have done better (${btc >= 0 ? "+" : ""}${btc.toFixed(1)}%).`)
  } else if (verdict === "MADE MONEY") {
    summary = `${name} made money: ${money(start)} became ${money(final)} (+${ret.toFixed(1)}%) over the last ${days} days, ` +
      `with ${wins} of ${trips.length} trades winning (${winRate.toFixed(0)}%) after ${money(fees)} of fees. ` +
      `BTC itself moved ${btc >= 0 ? "+" : ""}${btc.toFixed(1)}%.` +
      (trips.length < 20 ? ` Only ${trips.length} trades: too few to tell skill from luck.` : ` One good month is not proof on its own.`)
  } else {
    summary = `${name} roughly broke even over the last ${days} days (${money(final)}), with ${trips.length} trades and ${money(fees)} of fees.`
  }
  summary += ` Worst drop from a high point: ${maxDd.toFixed(1)}%.`

  return {
    days,
    from: new Date(from).toISOString().slice(0, 16).replace("T", " "),
    to: new Date(r.lastStepMs).toISOString().slice(0, 16).replace("T", " "),
    starting_balance: start,
    final_balance: final,
    return_pct: ret,
    btc_change_pct: btc,
    total_trades: trips.length,
    wins,
    win_rate_pct: winRate,
    best_trade: byPnl.at(-1) ?? null,
    worst_trade: byPnl[0] ?? null,
    avg_win_pct: average(trips.filter((t) => t.pnl_usd > 0).map((t) => t.pnl_pct)),
    avg_loss_pct: average(trips.filter((t) => t.pnl_usd <= 0).map((t) => t.pnl_pct)),
    exits: { take_profit: count("TAKE_PROFIT"), stop_loss: count("STOP_LOSS"), ema_cross_down: count("EMA_CROSS_DOWN"), trailing_stop: count("TRAILING_STOP") },
    fees_usd: fees,
    max_drawdown_pct: maxDd,
    open_trade: r.state.position ? { bought_at: r.state.position.opened_at, buy_price: r.state.position.entry_price } : null,
    last_trades: trips.slice(-10).reverse(),
    verdict,
    summary,
  }
}

const average = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
