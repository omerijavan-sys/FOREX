// sweep_v3.mts - tries every combination of Strategy V3's three exit settings on past prices.
// PAPER TRADING ONLY: a simulation on real past Binance prices. Changes nothing live.
//
// Run from the web/ folder (Node 22 or newer):
//   node scripts/sweep_v3.mts
//
// Periods: the last 365 days, the last 180 days, and, to check for overfitting, the OLDER half
// (365 to 180 days ago) on its own: settings picked there are then judged on the newer half.

import { summarize } from "../src/backtest.mts"
import { getCandlesRange } from "../src/binance.mts"
import { INTERVAL_MS, WINDOW } from "../src/v2/strategy.mts"
import { replayV3 } from "../src/v3/replay.mts"
import type { V3Params } from "../src/v3/tick.mts"

const DAY_MS = 86_400_000, STEP_MS = 5 * 60_000
const STOPS = [0.01, 0.015, 0.02]
const STARTS = [0.015, 0.025, 0.035]
const TRAILS = [0.01, 0.02, 0.03]

const now = Date.now()
const from365 = Math.floor((now - 365 * DAY_MS) / STEP_MS) * STEP_MS
const from180 = Math.floor((now - 180 * DAY_MS) / STEP_MS) * STEP_MS
console.log("Downloading 365 days of 1-hour and 5-minute candles (in 1000-candle pages)...")
const [c1h, c5] = await Promise.all([
  getCandlesRange("1h", from365 - (WINDOW + 2) * INTERVAL_MS, now),
  getCandlesRange("5m", from365 - STEP_MS, now),
])
const c5Older = c5.filter((c) => c.time + STEP_MS < from180) // 365 to 180 days ago only

type Result = ReturnType<typeof summarize>
type Row = { p: V3Params; label: string; y: Result; h: Result; older: Result }
const rows: Row[] = []
const pc = (x: number) => (x * 100).toFixed(1) + "%"
for (const stop_loss_pct of STOPS) for (const trail_start_pct of STARTS) for (const trail_pct of TRAILS) {
  const p = { stop_loss_pct, trail_start_pct, trail_pct }
  rows.push({
    p,
    label: `stop -${pc(stop_loss_pct)}, trail from +${pc(trail_start_pct)}, trail ${pc(trail_pct)}`,
    y: summarize(replayV3(c1h, c5, from365, p), c5, from365, 365, "V3"),
    h: summarize(replayV3(c1h, c5, from180, p), c5, from180, 180, "V3"),
    older: summarize(replayV3(c1h, c5Older, from365, p), c5Older, from365, 185, "V3"),
  })
}

const f = (n: number | null, d = 2) => (n == null ? "–" : (n >= 0 ? "+" : "") + n.toFixed(d))
const line = (r: Row, s: Result) =>
  `${r.label.padEnd(46)} $${s.final_balance.toFixed(2).padStart(7)} ${f(s.return_pct, 1).padStart(6)}%  ` +
  `${String(s.total_trades).padStart(3)} trades  win ${s.win_rate_pct.toFixed(0).padStart(2)}%  ` +
  `avg win ${f(s.avg_win_pct)}%  avg loss ${f(s.avg_loss_pct)}%  fees $${s.fees_usd.toFixed(2)}`

console.log(`\nBTC buy-and-hold: 365d ${f(rows[0].y.btc_change_pct, 1)}%, 180d ${f(rows[0].h.btc_change_pct, 1)}%, older half ${f(rows[0].older.btc_change_pct, 1)}%`)
const by365 = [...rows].sort((a, b) => b.y.final_balance - a.y.final_balance)
console.log("\nTOP 5 by final balance, last 365 days:")
by365.slice(0, 5).forEach((r, i) => console.log(`${i + 1}. ${line(r, r.y)}`))
console.log("\nSame 5, last 180 days:")
by365.slice(0, 5).forEach((r, i) => console.log(`${i + 1}. ${line(r, r.h)}`))
console.log("\nAll 27, last 365 days (best to worst):")
by365.forEach((r, i) => console.log(`${String(i + 1).padStart(2)}. ${line(r, r.y)}`))

const both = rows.filter((r) => r.y.return_pct > 0 && r.h.return_pct > 0)
console.log(`\nProfitable in BOTH 365d and 180d: ${both.length} of ${rows.length}`)
both.forEach((r) => console.log(`  ${r.label}: 365d ${f(r.y.return_pct, 1)}%, 180d ${f(r.h.return_pct, 1)}%`))
console.log(`Profitable in 365d: ${rows.filter((r) => r.y.return_pct > 0).length}; in 180d: ${rows.filter((r) => r.h.return_pct > 0).length}`)

// Overfitting check: pick the best on the older half only, then look at the newer half it never saw
const pickOlder = [...rows].sort((a, b) => b.older.final_balance - a.older.final_balance)[0]
const newerRank = [...rows].sort((a, b) => b.h.final_balance - a.h.final_balance).indexOf(pickOlder) + 1
console.log(`\nOut-of-sample check: best on the OLDER half (365-180 days ago) was "${pickOlder.label}"`)
console.log(`  older half (where it was picked): ${f(pickOlder.older.return_pct, 1)}%   newer half (unseen): ${f(pickOlder.h.return_pct, 1)}%, rank ${newerRank} of 27`)
const best = by365[0]
console.log(`Best on 365d ("${best.label}"): older half ${f(best.older.return_pct, 1)}%, newer half ${f(best.h.return_pct, 1)}%`)
const spread = rows.map((r) => r.y.return_pct).sort((a, b) => a - b)
console.log(`Spread of all 27 on 365d: from ${f(spread[0], 1)}% to ${f(spread[26], 1)}%, median ${f(spread[13], 1)}%`)
