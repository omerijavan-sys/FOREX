// binance.mts - reads BTC/USDT prices from Binance's public API (no key, read only).
// Like data.py: tries api.binance.com first and switches to Binance US if it's blocked (451).

import type { Candle } from "./strategy.mts"

const BASES = ["https://api.binance.com", "https://api.binance.us"]
const SYMBOL = "BTCUSDT"

// Which base worked last time (kept while the function stays warm)
let baseIndex = 0

async function getJSON(path: string, params: Record<string, string | number>): Promise<any> {
  const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()
  let lastError = ""
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = BASES[baseIndex]
    try {
      const res = await fetch(`${base}${path}?${query}`, { signal: AbortSignal.timeout(8000) })
      if (res.status === 451 && baseIndex < BASES.length - 1) {
        // Blocked in this server's country: switch to Binance US and try again straight away
        baseIndex++
        continue
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${base}`)
      return await res.json()
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
  }
  throw new Error(`Binance unreachable: ${lastError}`)
}

function toCandle(k: any[]): Candle & { closeTime: number } {
  return { time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], closeTime: k[6] }
}

const INTERVAL_MS: Record<string, number> = { "5m": 300_000, "15m": 900_000, "1h": 3_600_000 }

// The last `count` FINISHED candles of this size, oldest first. A candle still forming is left out.
export async function getClosedCandles(interval: "5m" | "15m" | "1h", count: number, nowMs = Date.now()): Promise<Candle[]> {
  const raw = await getJSON("/api/v3/klines", { symbol: SYMBOL, interval, limit: count + 2 })
  if (!Array.isArray(raw) || raw.length < 2) throw new Error("Unexpected candle data from Binance")
  const done = raw.map(toCandle).filter((c) => c.closeTime < nowMs)
  if (done.length < count) throw new Error(`Binance returned only ${done.length} finished ${interval} candles`)
  return done.slice(-count)
}

// Every finished candle of this size from startMs (its open time) until nowMs, oldest first.
// Binance gives at most 1000 candles per request, so the period is split into 1000-candle pages.
// symbol: BTCUSDT unless given (the multi-coin backtest also reads ETH, SOL and BNB)
export async function getCandlesRange(interval: "5m" | "15m" | "1h", startMs: number, nowMs: number, symbol = SYMBOL): Promise<Candle[]> {
  const step = INTERVAL_MS[interval]
  const first = Math.ceil(startMs / step) * step
  const pageStarts: number[] = []
  for (let t = first; t < nowMs; t += 1000 * step) pageStarts.push(t)
  // At most 8 requests at a time, so a long backtest (~150 pages for a year) stays within Binance's limits
  const pages: any[] = new Array(pageStarts.length)
  let next = 0
  const worker = async () => {
    while (next < pageStarts.length) {
      const k = next++
      pages[k] = await getJSON("/api/v3/klines", { symbol, interval, startTime: pageStarts[k], limit: 1000 })
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, pageStarts.length) }, worker))
  const out: Candle[] = []
  for (const raw of pages) {
    if (!Array.isArray(raw)) throw new Error("Unexpected candle data from Binance")
    for (const k of raw) {
      const c = toCandle(k)
      if (c.closeTime < nowMs && (!out.length || c.time > out[out.length - 1].time)) out.push(c)
    }
  }
  return out
}

// The live BTC price right now
export async function getCurrentPrice(): Promise<number> {
  const answer = await getJSON("/api/v3/ticker/price", { symbol: SYMBOL })
  const price = Number(answer?.price)
  if (!(price > 0)) throw new Error("Unexpected price data from Binance")
  return price
}
