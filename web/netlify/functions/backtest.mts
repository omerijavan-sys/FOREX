// backtest.mts - backtests on real past Binance prices, with a fresh $1000 paper balance.
// PAPER TRADING ONLY. Read only: it never touches the live bot's wallet or its on/off switch.
//
//   GET /api/backtest                      V1 (the live strategy), last 30 days (?days= 1 to 60)
//   GET /api/backtest?compare=1&days=N     V1 vs the Strategy V2 candidate on the same prices,
//                                          N = 30, 180 or 365
//   GET /api/backtest?compare=v2v3&days=N  V2 vs the Strategy V3 candidate (same entries, new exits)
//
// Comparisons are saved for 15 minutes, so repeated clicks don't re-download ~150 pages of candles.

import type { Config } from "@netlify/functions"
import { getStore } from "@netlify/blobs"
import { compareV1V2, compareV2V3, runBacktest } from "../../src/backtest.mts"

const COMPARE_DAYS = [30, 180, 365]
const CACHE_MS = 15 * 60_000

export default async (req: Request) => {
  const params = new URL(req.url).searchParams
  const asked = Math.round(Number(params.get("days") ?? 30))
  try {
    if (params.get("compare")) {
      if (!COMPARE_DAYS.includes(asked)) return Response.json({ error: "days must be 30, 180 or 365" }, { status: 400 })
      const store = getStore({ name: "backtests", consistency: "strong" })
      const pair = params.get("compare") === "v2v3" ? "v2v3" : "v1v2"
      const key = pair === "v1v2" ? `compare-${asked}` : `compare-${pair}-${asked}`
      const saved = (await store.get(key, { type: "json" }).catch(() => null)) as { at: number; result: unknown } | null
      if (saved && Date.now() - saved.at < CACHE_MS) return reply({ ...(saved.result as object), computed_at: saved.at, cached: true })
      const result = pair === "v2v3" ? await compareV2V3(asked) : await compareV1V2(asked)
      const at = Date.now()
      await store.setJSON(key, { at, result }).catch(() => {})
      return reply({ ...result, computed_at: at, cached: false })
    }
    const days = Number.isFinite(asked) ? Math.min(60, Math.max(1, asked)) : 30
    return reply(await runBacktest(days))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return Response.json({ error: `Couldn't run the backtest: ${message}` }, { status: 502 })
  }
}

const reply = (body: unknown) => Response.json(body, { headers: { "cache-control": "no-store" } })

export const config: Config = { path: "/api/backtest" }
