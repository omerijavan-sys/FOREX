// sizing.mts - position-size test for V3 and V4-C on the 2023-2024 bull run and the last 365 days.
// PAPER TRADING ONLY: a simulation on real past Binance prices. Changes nothing live.
//
// Run from the web/ folder (Node 22 or newer):
//   node scripts/sizing.mts
//
// Same rules as before; only the share of the balance put into each trade changes: 25/50/75/100%.
// "Max drawdown" here is the deepest fall of the account value from its high, checked every
// 5 minutes WITH the open trade valued at the current price (stricter than counting closed trades only).

import { summarize } from "../src/backtest.mts"
import { getCandlesRange } from "../src/binance.mts"
import { type Candle } from "../src/strategy.mts"
import { FEE_PCT, type TradeRow } from "../src/trader.mts"
import { INTERVAL_MS, WINDOW } from "../src/v2/strategy.mts"
import { replayV3 } from "../src/v3/replay.mts"
import { replayV4 } from "../src/v4/replay.mts"

const DAY_MS = 86_400_000, STEP_MS = 5 * 60_000
const now = Math.floor(Date.now() / STEP_MS) * STEP_MS
const PERIODS = [
  { name: "BULL: 2023-01-01 to 2024-12-31", from: Date.UTC(2023, 0, 1), to: Date.UTC(2025, 0, 1) },
  { name: "BEAR: last 365 days", from: now - 365 * DAY_MS, to: now },
]
const SIZES = [0.25, 0.5, 0.75, 1]
const STRATEGIES: [string, (c1h: Candle[], c5: Candle[], from: number, size: number) => ReturnType<typeof replayV3>][] = [
  ["V3", (a, b, c, size) => replayV3(a, b, c, undefined, size)],
  ["V4-C RSI pullback", (a, b, c, size) => replayV4("C", a, b, c, size)],
]
const stampOf = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ")

// Deepest fall of the account value (cash + open trade at the 5-minute close), in %
function markToMarketDrawdown(trades: TradeRow[], c5: Candle[], from: number): number {
  const byTime = new Map<string, TradeRow[]>()
  for (const t of trades) byTime.set(t.time, [...(byTime.get(t.time) ?? []), t])
  let cash = 1000, qty = 0, peak = 1000, worst = 0
  for (const bar of c5) {
    const t = bar.time + STEP_MS
    if (t < from) continue
    for (const tr of byTime.get(stampOf(t)) ?? []) {
      cash = +tr.balance_after
      qty = tr.action === "BUY" ? +tr.quantity : 0
    }
    const value = cash + qty * bar.close * (1 - FEE_PCT)
    peak = Math.max(peak, value)
    worst = Math.max(worst, (1 - value / peak) * 100)
  }
  return worst
}

const f = (n: number, d = 1) => (n >= 0 ? "+" : "") + n.toFixed(d)
const best: Record<string, { size: number; ret: number; dd: number } | null> = {}

for (const p of PERIODS) {
  const [c1h, c5] = await Promise.all([
    getCandlesRange("1h", p.from - (WINDOW + 2) * INTERVAL_MS, p.to),
    getCandlesRange("5m", p.from - STEP_MS, p.to),
  ])
  const days = Math.round((p.to - p.from) / DAY_MS)
  let header = false
  for (const [name, run] of STRATEGIES) {
    for (const size of SIZES) {
      const r = run(c1h, c5, p.from, size)
      const s = summarize(r, c5, p.from, days, name)
      if (!header) {
        console.log(`\n=== ${p.name} === BTC buy-and-hold ${f(s.btc_change_pct)}% ($1000 -> $${(1000 * (1 + s.btc_change_pct / 100)).toFixed(2)})`)
        console.log(`${"Strategy".padEnd(19)}${"Size".padStart(5)}${"Final".padStart(11)}${"Return".padStart(9)}${"Max drawdown".padStart(14)}${"Worst loss".padStart(12)}${"Trades".padStart(8)}`)
        header = true
      }
      const dd = markToMarketDrawdown(r.state.trades, c5, p.from)
      const losses = r.state.trades.filter((t) => t.action === "SELL").map((t) => +t.pnl_usd)
      const worstLoss = Math.min(0, ...losses)
      console.log(`${name.padEnd(19)}${(size * 100 + "%").padStart(5)}${("$" + s.final_balance.toFixed(2)).padStart(11)}${(f(s.return_pct) + "%").padStart(9)}` +
        `${(dd.toFixed(1) + "%").padStart(14)}${("$" + worstLoss.toFixed(2)).padStart(12)}${String(s.total_trades).padStart(8)}`)
    }
  }
}
