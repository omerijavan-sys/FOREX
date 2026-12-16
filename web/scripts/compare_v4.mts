// compare_v4.mts - V4: three entry rules with identical exits, on the same past prices.
// PAPER TRADING ONLY: a simulation on real past Binance prices. Changes nothing live.
//
// Run from the web/ folder (Node 22 or newer):
//   node scripts/compare_v4.mts
//
// For each entry (A control, B breakout, C pullback) and each period (last 365 days, last 180 days,
// and the older half, 365 to 180 days ago), it prints the results and the expectancy:
//   expectancy = win rate x average win - loss rate x average loss   (per trade, % of the trade)
// plus how many "standard errors" that is from zero, a rough check of whether it could be luck.

import { summarize } from "../src/backtest.mts"
import { getCandlesRange } from "../src/binance.mts"
import { INTERVAL_MS, WINDOW } from "../src/v2/strategy.mts"
import { ENTRY_LABELS, type EntryName } from "../src/v4/entries.mts"
import { replayV4 } from "../src/v4/replay.mts"

const DAY_MS = 86_400_000, STEP_MS = 5 * 60_000
const now = Date.now()
const from365 = Math.floor((now - 365 * DAY_MS) / STEP_MS) * STEP_MS
const from180 = Math.floor((now - 180 * DAY_MS) / STEP_MS) * STEP_MS
console.log("Downloading 365 days of 1-hour and 5-minute candles (in 1000-candle pages)...")
const [c1h, c5] = await Promise.all([
  getCandlesRange("1h", from365 - (WINDOW + 2) * INTERVAL_MS, now),
  getCandlesRange("5m", from365 - STEP_MS, now),
])
const c5Older = c5.filter((c) => c.time + STEP_MS < from180)

const periods = [
  { name: "Last 365 days", from: from365, c5, days: 365 },
  { name: "Last 180 days", from: from180, c5, days: 180 },
  { name: "Older half (365-180 days ago)", from: from365, c5: c5Older, days: 185 },
]
const f = (n: number | null | undefined, d = 2) => (n == null ? "–" : (n >= 0 ? "+" : "") + n.toFixed(d))

for (const p of periods) {
  const first = summarize(replayV4("A", c1h, p.c5, p.from), p.c5, p.from, p.days, "A")
  console.log(`\n=== ${p.name}: ${first.from} to ${first.to} UTC, BTC buy-and-hold ${f(first.btc_change_pct, 1)}% ===`)
  for (const entry of ["A", "B", "C"] as EntryName[]) {
    const r = replayV4(entry, c1h, p.c5, p.from)
    const s = summarize(r, p.c5, p.from, p.days, entry)
    const pnls = r.state.trades.filter((t) => t.action === "SELL").map((t) => +t.pnl_pct)
    const n = pnls.length
    const mean = n ? pnls.reduce((a, b) => a + b, 0) / n : 0
    const sd = n > 1 ? Math.sqrt(pnls.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0
    const se = n > 1 ? sd / Math.sqrt(n) : 0
    const winRate = s.win_rate_pct / 100
    const expectancy = n ? winRate * (s.avg_win_pct ?? 0) - (1 - winRate) * Math.abs(s.avg_loss_pct ?? 0) : null
    console.log(`\n${ENTRY_LABELS[entry]}`)
    console.log(`  Final balance $${s.final_balance.toFixed(2)} (${f(s.return_pct, 1)}%)   trades ${n}   win rate ${s.win_rate_pct.toFixed(0)}%   fees $${s.fees_usd.toFixed(2)}   worst drop ${s.max_drawdown_pct.toFixed(1)}%`)
    console.log(`  Avg win ${f(s.avg_win_pct)}%   avg loss ${f(s.avg_loss_pct)}%   biggest win ${s.best_trade && s.best_trade.pnl_usd > 0 ? `$${s.best_trade.pnl_usd.toFixed(2)} (${f(s.best_trade.pnl_pct)}%)` : "–"}`)
    console.log(`  Expectancy ${f(expectancy)}% per trade   (${se ? f(mean / se, 1) : "–"} standard errors from zero${s.open_trade ? "; one trade still open at the end" : ""})`)
  }
}
