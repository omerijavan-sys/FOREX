// backtest.mts - replays the online bot over the past, using exactly the code that runs on Netlify.
// PAPER TRADING ONLY: no orders, just a simulation on real past prices.
//
// Run from the web/ folder (Node 22 or newer):
//   node scripts/backtest.mts            last 30 days
//   node scripts/backtest.mts 90         last 90 days
//   node scripts/backtest.mts 30 --json  also write the trade list to backtest_trades.json

import { writeFileSync } from "node:fs"
import { getCandlesRange } from "../src/binance.mts"
import { INTERVAL_MS, WINDOW } from "../src/strategy.mts"
import { replay } from "../src/report.mts"

const days = Number(process.argv[2] ?? 30)
const STEP_MS = 5 * 60_000
const now = Date.now()
const from = Math.floor((now - days * 86_400_000) / STEP_MS) * STEP_MS

console.log(`Downloading ${days} days of 5- and 15-minute BTC/USDT candles from Binance...`)
const [c15, c5] = await Promise.all([
  getCandlesRange("15m", from - (WINDOW + 2) * INTERVAL_MS, now),
  getCandlesRange("5m", from - STEP_MS, now),
])
const r = replay(c15, c5, from)
const sells = r.state.trades.filter((t) => t.action === "SELL")
const pnls = sells.map((t) => +t.pnl_usd)
const wins = pnls.filter((p) => p > 0).length
const by = (reason: string) => sells.filter((t) => t.reason === reason).length

// Worst drop from a peak, counting the balance after each closed trade
let peak = r.state.starting_balance, maxDd = 0
for (const t of sells) { peak = Math.max(peak, +t.balance_after); maxDd = Math.max(maxDd, (1 - +t.balance_after / peak) * 100) }
const firstPrice = c5.find((c) => c.time + STEP_MS >= from)?.close ?? r.lastPrice

console.log(`
Period:          ${new Date(from).toISOString().slice(0, 16)} to ${new Date(r.lastStepMs).toISOString().slice(0, 16)} UTC (${r.steps} rounds)
Start / end:     $1,000.00 -> $${(1000 * (1 + r.ret / 100)).toFixed(2)} (${r.ret >= 0 ? "+" : ""}${r.ret.toFixed(1)}%)
BTC itself:      ${((r.lastPrice / firstPrice - 1) * 100).toFixed(1)}% (just holding)
Closed trades:   ${sells.length} (${(sells.length / days).toFixed(1)} a day), ${wins} won (${sells.length ? ((wins / sells.length) * 100).toFixed(0) : 0}%)
How they ended:  ${by("TAKE_PROFIT")} take profit, ${by("STOP_LOSS")} stop loss, ${by("EMA 9 crossed below EMA 21")} EMA cross down
Biggest loss:    $${Math.min(0, ...pnls).toFixed(2)}   Biggest win: $${Math.max(0, ...pnls).toFixed(2)}
Fees paid:       about $${(r.state.trades.reduce((sum, t) => sum + +t.price * +t.quantity, 0) * 0.001).toFixed(2)}
Worst drop:      ${maxDd.toFixed(1)}%${r.state.position ? "\n(A trade is still open at the end; it's counted at the last price.)" : ""}`)

if (process.argv.includes("--json")) {
  writeFileSync("backtest_trades.json", JSON.stringify(r.state.trades, null, 2))
  console.log("\nTrades written to backtest_trades.json")
}
