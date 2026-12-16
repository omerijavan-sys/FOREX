// binance.mts - reads BTC/USDT prices from Binance's public API (no key, read only).
// Like data.py: tries api.binance.com first and switches to Binance US if it's blocked (451).

import type { Candle } from "./strategy.mts"

const BASES = ["https://api.binance.com", "https://api.binance.us"]
const SYMBOL = "BTCUSDT"
const DAY_MS = 86_400_000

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

// The last 100 FINISHED daily candles, oldest first (like data.get_closed_candles)
export async function getClosedCandles(): Promise<Candle[]> {
  const raw = await getJSON("/api/v3/klines", { symbol: SYMBOL, interval: "1d", limit: 101 })
  if (!Array.isArray(raw) || raw.length < 2) throw new Error("Unexpected candle data from Binance")
  // Drop the newest candle: it's still forming
  return raw.slice(0, -1).map(toCandle).slice(-100)
}

// Finished daily candles from `startMs` until now (up to ~2.7 years), for the trial report's backtest
export async function getCandlesSince(startMs: number, nowMs: number): Promise<Candle[]> {
  const out: Candle[] = []
  let from = startMs
  while (from < nowMs) {
    const raw = await getJSON("/api/v3/klines", { symbol: SYMBOL, interval: "1d", startTime: from, limit: 1000 })
    if (!Array.isArray(raw) || raw.length === 0) break
    for (const k of raw) {
      const c = toCandle(k)
      if (c.closeTime <= nowMs) out.push(c) // Only finished candles
    }
    from = raw[raw.length - 1][0] + DAY_MS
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
