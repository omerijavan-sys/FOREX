// compare_periods.mts - V2, V3 and V4 (entries A, B, C) on the 2023-2024 bull run and on the last
// 365 days, side by side. PAPER TRADING ONLY: a simulation on real past Binance prices.
//
// Run from the web/ folder (Node 22 or newer):
//   node scripts/compare_periods.mts
//
// All start with $1000 and put 25% of the balance into each trade. Each strategy keeps its own rules:
//   V2: EMA 9/21 cross + RSI 45-65 above EMA 200; exits: EMA cross down, -1.5% stop, +3% target
//   V3: V2's entry; exits: -2% stop, trailing from +2%, 1.5% trail
//   V4 A/B/C: entries A (EMA cross), B (20-hour breakout), C (RSI pullback), above EMA 200;
//             exits: -2% stop, trailing from +3.5%, 1% trail
// Every strategy has the 4-hour cooldown after a losing trade.

import { summarize } from "../src/backtest.mts"
import { getCandlesRange } from "../src/binance.mts"
import { type Candle } from "../src/strategy.mts"
import { INTERVAL_MS, WINDOW } from "../src/v2/strategy.mts"
import { replayV2 } from "../src/v2/replay.mts"
import { replayV3 } from "../src/v3/replay.mts"
import { replayV4 } from "../src/v4/replay.mts"

const DAY_MS = 86_400_000, STEP_MS = 5 * 60_000
const now = Math.floor(Date.now() / STEP_MS) * STEP_MS

const PERIODS = [
  { name: "BULL: 2023-01-01 to 2024-12-31", from: Date.UTC(2023, 0, 1), to: Date.UTC(2025, 0, 1) },
  { name: "BEAR: last 365 days", from: now - 365 * DAY_MS, to: now },
]

const STRATEGIES: [string, (c1h: Candle[], c5: Candle[], from: number) => ReturnType<typeof replayV2>][] = [
  ["V2", replayV2],
  ["V3", (a, b, c) => replayV3(a, b, c)],
  ["V4-A EMA cross", (a, b, c) => replayV4("A", a, b, c)],
  ["V4-B breakout", (a, b, c) => replayV4("B", a, b, c)],
  ["V4-C RSI pullback", (a, b, c) => replayV4("C", a, b, c)],
]

// Count missing candles (Binance has a few known outages); a big gap would make the test unreliable
function gaps(candles: Candle[], stepMs: number) {
  let missing = 0, longest = 0
  for (let i = 1; i < candles.length; i++) {
    const skipped = (candles[i].time - candles[i - 1].time) / stepMs - 1
    if (skipped > 0) { missing += skipped; longest = Math.max(longest, skipped) }
  }
  return { missing, longest }
}

const f = (n: number | null | undefined, d = 2) => (n == null ? "–" : (n >= 0 ? "+" : "") + n.toFixed(d))
const summary: Record<string, Record<string, { ret: number; exp: number | null; trades: number }>> = {}

for (const p of PERIODS) {
  const t0 = Date.now()
  const [c1h, c5] = await Promise.all([
    getCandlesRange("1h", p.from - (WINDOW + 2) * INTERVAL_MS, p.to),
    getCandlesRange("5m", p.from - STEP_MS, p.to),
  ])
  const g5 = gaps(c5, STEP_MS), g1 = gaps(c1h, INTERVAL_MS)
  console.log(`\n=== ${p.name} ===`)
  console.log(`Downloaded ${c5.length.toLocaleString()} five-minute and ${c1h.length.toLocaleString()} one-hour candles in ${((Date.now() - t0) / 1000).toFixed(1)}s ` +
    `(${new Date(c5[0].time).toISOString().slice(0, 16)} to ${new Date(c5[c5.length - 1].time + STEP_MS).toISOString().slice(0, 16)} UTC). ` +
    `Missing: ${g5.missing} five-minute (longest gap ${g5.longest}), ${g1.missing} one-hour (longest gap ${g1.longest}).`)
  const days = Math.round((p.to - p.from) / DAY_MS)
  for (const [name, run] of STRATEGIES) {
    const r = run(c1h, c5, p.from)
    const s = summarize(r, c5, p.from, days, name)
    const w = s.win_rate_pct / 100
    const exp = s.total_trades ? w * (s.avg_win_pct ?? 0) - (1 - w) * Math.abs(s.avg_loss_pct ?? 0) : null
    ;(summary[name] ??= {})[p.name] = { ret: s.return_pct, exp, trades: s.total_trades }
    if (name === "V2") console.log(`BTC buy-and-hold: ${f(s.btc_change_pct, 1)}%  ($1000 -> $${(1000 * (1 + s.btc_change_pct / 100)).toFixed(2)})`)
    console.log(`\n${name}`)
    console.log(`  Final $${s.final_balance.toFixed(2)} (${f(s.return_pct, 1)}%)   trades ${s.total_trades}   win rate ${s.win_rate_pct.toFixed(0)}%   fees $${s.fees_usd.toFixed(2)}   max drawdown ${s.max_drawdown_pct.toFixed(1)}%`)
    console.log(`  Avg win ${f(s.avg_win_pct)}%   avg loss ${f(s.avg_loss_pct)}%   biggest win ${s.best_trade && s.best_trade.pnl_usd > 0 ? `$${s.best_trade.pnl_usd.toFixed(2)} (${f(s.best_trade.pnl_pct)}%)` : "–"}   expectancy ${f(exp)}% per trade${s.open_trade ? "   (1 trade open at the end, counted at the last price)" : ""}`)
  }
}

console.log("\n=== Works in both? (return, expectancy per trade) ===")
for (const [name] of STRATEGIES) {
  const [bull, bear] = PERIODS.map((p) => summary[name][p.name])
  const both = bull.ret > 0 && bear.ret > 0
  console.log(`${name.padEnd(18)} bull ${f(bull.ret, 1).padStart(6)}% (${f(bull.exp)}%/trade, ${bull.trades} trades)   bear ${f(bear.ret, 1).padStart(6)}% (${f(bear.exp)}%/trade, ${bear.trades} trades)   ${both ? "PROFITABLE IN BOTH" : "not in both"}`)
}
