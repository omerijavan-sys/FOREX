// multi_asset.mts - V4-C on BTC, ETH, SOL and BNB with one shared $1000 paper wallet, vs BTC-only V4-C.
// PAPER TRADING ONLY: a simulation on real past Binance prices. Changes nothing live.
//
// Run from the web/ folder (Node 22 or newer):
//   node scripts/multi_asset.mts
// Optional: MULTI_CACHE=/some/folder keeps the downloaded candles there, so a second run is instant.
//
// Rules: see src/multi/replay.mts. 75% of the balance per trade, one open trade at a time across all coins.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs"
import { getCandlesRange } from "../src/binance.mts"
import { type Candle } from "../src/strategy.mts"
import { INTERVAL_MS, WINDOW } from "../src/v2/strategy.mts"
import { replayMulti, type CoinData, type MultiTrade } from "../src/multi/replay.mts"
import { replayV4 } from "../src/v4/replay.mts"

const DAY_MS = 86_400_000, STEP_MS = 5 * 60_000
const now = Math.floor(Date.now() / STEP_MS) * STEP_MS
const PERIODS = [
  { key: "bull", name: "BULL: 2023-01-01 to 2024-12-31", from: Date.UTC(2023, 0, 1), to: Date.UTC(2025, 0, 1) },
  { key: "bear", name: "BEAR: last 365 days", from: now - 365 * DAY_MS, to: now },
]
const SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"]
const SIZE = 0.75
const CACHE = process.env.MULTI_CACHE

async function candles(symbol: string, interval: "1h" | "5m", from: number, to: number, key: string): Promise<Candle[]> {
  const file = CACHE && `${CACHE}/${symbol}-${interval}-${key}-${from}-${to}.json`
  if (file && existsSync(file)) return JSON.parse(readFileSync(file, "utf8"))
  const out = await getCandlesRange(interval, from, to, symbol)
  if (file) { mkdirSync(CACHE!, { recursive: true }); writeFileSync(file, JSON.stringify(out)) }
  return out
}

// Gaps in the 5-minute data (Binance outages), reported so they can't hide
function gaps(c5: Candle[]): number {
  let n = 0
  for (let i = 1; i < c5.length; i++) if (c5[i].time - c5[i - 1].time > STEP_MS) n++
  return n
}

function stats(trades: MultiTrade[], days: number) {
  const sells = trades.filter((t) => t.action === "SELL")
  const pcts = sells.map((t) => +t.pnl_pct)
  const wins = pcts.filter((p) => p > 0), losses = pcts.filter((p) => p <= 0)
  const n = pcts.length
  const mean = n ? pcts.reduce((a, b) => a + b, 0) / n : 0
  const sd = n > 1 ? Math.sqrt(pcts.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0
  const worstLossPct = Math.max(0, ...sells.map((t) => -(+t.pnl_usd) / (+t.balance_after - +t.pnl_usd) * 100))
  const perCoin: Record<string, number> = {}
  for (const t of sells) perCoin[t.symbol] = (perCoin[t.symbol] ?? 0) + 1
  return {
    n, perYear: n / (days / 365), winRate: n ? (wins.length / n) * 100 : 0,
    avgWin: wins.length ? wins.reduce((a, b) => a + b, 0) / wins.length : 0,
    avgLoss: losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : 0,
    mean, se: n > 1 ? sd / Math.sqrt(n) : 0, t: n > 1 && sd > 0 ? mean / (sd / Math.sqrt(n)) : 0,
    worstLossPct, perCoin, pcts,
  }
}

const f = (n: number, d = 1) => (n >= 0 ? "+" : "") + n.toFixed(d)
const short = (s: string) => s.replace("USDT", "")
const pooled: Record<string, number[]> = {}

for (const p of PERIODS) {
  const days = Math.round((p.to - p.from) / DAY_MS)
  const data: CoinData[] = []
  for (const symbol of SYMBOLS) {
    const [c1h, c5] = await Promise.all([
      candles(symbol, "1h", p.from - (WINDOW + 2) * INTERVAL_MS, p.to, p.key),
      candles(symbol, "5m", p.from - STEP_MS, p.to, p.key),
    ])
    data.push({ symbol, c1h, c5 })
  }
  console.log(`\n=== ${p.name} (${days} days) ===`)
  console.log("Buy and hold: " + data.map((d) => {
    const first = d.c5.find((b) => b.time + STEP_MS >= p.from)!, last = d.c5[d.c5.length - 1]
    return `${short(d.symbol)} ${f((last.close / first.close - 1) * 100)}%`
  }).join(" · ") + "   (5-min gaps: " + data.map((d) => `${short(d.symbol)} ${gaps(d.c5)}`).join(", ") + ")")

  // Check first: BTC alone through the multi-coin code must equal the BTC-only V4-C backtest
  const btcOnly = replayMulti([data[0]], p.from, SIZE)
  const ref = replayV4("C", data[0].c1h, data[0].c5, p.from, SIZE)
  const a = JSON.stringify(btcOnly.state.trades.map(({ reason, ...r }) => r))
  const b = JSON.stringify(ref.state.trades.map(({ reason, ...r }) => r))
  console.log(`Check: BTC alone in the multi-coin code vs BTC-only V4-C: ${a === b ? "IDENTICAL" : "DIFFERENT"} (${ref.state.trades.length} trade rows, ${f(ref.ret, 2)}% vs ${f(btcOnly.ret, 2)}%)`)
  if (a !== b) process.exit(1)

  const runs: [string, ReturnType<typeof replayMulti>][] = [
    ["BTC only (live V4-C)", btcOnly],
    ...data.slice(1).map((d) => [`${short(d.symbol)} only`, replayMulti([d], p.from, SIZE)] as [string, ReturnType<typeof replayMulti>]),
    ["ALL 4, shared wallet", replayMulti(data, p.from, SIZE)],
  ]
  console.log(`${"Run".padEnd(22)}${"Final".padStart(10)}${"Return".padStart(8)}${"Trades".padStart(7)}${"/yr".padStart(5)}${"Win%".padStart(6)}${"AvgWin".padStart(8)}${"AvgLoss".padStart(8)}${"Avg/trade".padStart(10)}${"t".padStart(6)}${"MaxDD".padStart(7)}${"WorstLoss".padStart(10)}  Per coin`)
  for (const [name, r] of runs) {
    const s = stats(r.trades, days)
    if (name.startsWith("ALL") || name.startsWith("BTC")) (pooled[name] ??= []).push(...s.pcts)
    console.log(`${name.padEnd(22)}${("$" + r.finalEquity.toFixed(0)).padStart(10)}${(f(r.ret) + "%").padStart(8)}${String(s.n).padStart(7)}${s.perYear.toFixed(0).padStart(5)}` +
      `${s.winRate.toFixed(0).padStart(6)}${(f(s.avgWin, 2) + "%").padStart(8)}${(f(s.avgLoss, 2) + "%").padStart(8)}${(f(s.mean, 2) + "%").padStart(10)}${s.t.toFixed(1).padStart(6)}` +
      `${(r.maxDd.toFixed(1) + "%").padStart(7)}${(s.worstLossPct.toFixed(1) + "%").padStart(10)}  ` +
      Object.entries(s.perCoin).map(([k, v]) => `${short(k)} ${v}`).join(", ") + (r.open ? ` (+1 open in ${short(r.open)})` : ""))
  }
  const all = runs[runs.length - 1][1]
  console.log(`Shared wallet: signals per coin ${SYMBOLS.map((s, k) => `${short(s)} ${all.stats.signals[k]}`).join(", ")}; ` +
    `ignored because a trade was open: ${all.stats.ignored_busy.reduce((a, b) => a + b, 0)}; lost a same-hour tie: ${all.stats.lost_ties.reduce((a, b) => a + b, 0)}; skipped for cooldown: ${all.stats.cooldown_skips}`)
}

console.log("\n=== Both periods together (per-trade returns pooled) ===")
for (const [name, pcts] of Object.entries(pooled)) {
  const n = pcts.length, mean = pcts.reduce((a, b) => a + b, 0) / n
  const sd = Math.sqrt(pcts.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1))
  console.log(`${name.padEnd(22)} ${n} trades, average ${f(mean, 2)}% per trade, standard error ${(sd / Math.sqrt(n)).toFixed(2)}, t = ${(mean / (sd / Math.sqrt(n))).toFixed(2)}`)
}
