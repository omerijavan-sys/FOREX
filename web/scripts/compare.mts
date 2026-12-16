// compare.mts - V1 (live) vs Strategy V2 (candidate) on the same past prices, from the command line.
// PAPER TRADING ONLY: a simulation on real past Binance prices. Uses the same code as the
// backtest page's "Compare V1 vs V2" button (src/backtest.mts), plus a month-by-month view of V2.
//
// Run from the web/ folder (Node 22 or newer):
//   node scripts/compare.mts 180 365

import { compareV1V2 } from "../src/backtest.mts"
import { getCandlesRange } from "../src/binance.mts"
import { replayV2 } from "../src/v2/replay.mts"
import { checkV2, INTERVAL_MS, WINDOW } from "../src/v2/strategy.mts"

const DAY_MS = 86_400_000
const STEP_MS = 5 * 60_000
const money = (n: number) => `$${n.toFixed(2)}`
const pct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`

for (const days of process.argv.slice(2).map(Number)) {
  const { v1, v2 } = await compareV1V2(days)
  console.log(`\n=== Last ${days} days (${v1.from} to ${v1.to} UTC) ===`)
  const rows: [string, string, string][] = [
    ["Final balance", money(v1.final_balance), money(v2.final_balance)],
    ["Return", pct(v1.return_pct), pct(v2.return_pct)],
    ["Total trades", `${v1.total_trades}`, `${v2.total_trades}`],
    ["Win rate", `${v1.win_rate_pct.toFixed(0)}%`, `${v2.win_rate_pct.toFixed(0)}%`],
    ["Fees", money(v1.fees_usd), money(v2.fees_usd)],
    ["Max drawdown", `${v1.max_drawdown_pct.toFixed(1)}%`, `${v2.max_drawdown_pct.toFixed(1)}%`],
    ["BTC buy-and-hold", pct(v1.btc_change_pct), pct(v2.btc_change_pct)],
  ]
  console.log(`${"".padEnd(18)}${"V1 (live)".padStart(12)}${"V2".padStart(12)}`)
  for (const [a, b, c] of rows) console.log(`${a.padEnd(18)}${b.padStart(12)}${c.padStart(12)}`)

  // Month by month: how often V2 was allowed to buy (price above EMA 200), and what it did
  const now = Date.now()
  const from = Math.floor((now - days * DAY_MS) / STEP_MS) * STEP_MS
  const [c1h, c5] = await Promise.all([
    getCandlesRange("1h", from - (WINDOW + 2) * INTERVAL_MS, now),
    getCandlesRange("5m", from - STEP_MS, now),
  ])
  const r = replayV2(c1h, c5, from)
  const months = new Map<string, { hours: number; above: number; first: number; last: number; trades: number; wins: number; pnl: number }>()
  for (let j = WINDOW; j <= c1h.length; j++) {
    const candle = c1h[j - 1]
    if (candle.time < from) continue
    const key = new Date(candle.time).toISOString().slice(0, 7)
    const m = months.get(key) ?? { hours: 0, above: 0, first: candle.open, last: 0, trades: 0, wins: 0, pnl: 0 }
    m.hours++
    if (checkV2(c1h.slice(j - WINDOW, j).map((c) => c.close)).above_trend) m.above++
    m.last = candle.close
    months.set(key, m)
  }
  for (const t of r.state.trades) {
    if (t.action !== "SELL") continue
    const m = months.get(t.time.slice(0, 7))
    if (!m) continue
    m.trades++; m.pnl += +t.pnl_usd; if (+t.pnl_usd > 0) m.wins++
  }
  console.log(`\nV2 month by month    BTC   hours above EMA 200   V2 trades (won)   V2 P&L`)
  for (const [key, m] of months)
    console.log(`  ${key}   ${pct((m.last / m.first - 1) * 100).padStart(7)}   ${`${m.above} of ${m.hours} (${((m.above / m.hours) * 100).toFixed(0)}%)`.padStart(17)}   ${`${m.trades} (${m.wins})`.padStart(15)}   ${money(m.pnl).padStart(8)}`)
}
