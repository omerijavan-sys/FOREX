// backtest.mts - GET /api/backtest: runs the live bot's exact rules over the last 30 days of real
// Binance prices, with a fresh $1000 paper balance. PAPER TRADING ONLY.
//
// Read only: it never touches the live bot's wallet or its on/off switch.

import type { Config } from "@netlify/functions"
import { runBacktest } from "../../src/backtest.mts"

export default async (req: Request) => {
  // 30 days by default; ?days= allows 1 to 60 (more would be too slow for one request)
  const asked = Number(new URL(req.url).searchParams.get("days") ?? 30)
  const days = Number.isFinite(asked) ? Math.min(60, Math.max(1, Math.round(asked))) : 30
  try {
    const result = await runBacktest(days)
    return Response.json(result, { headers: { "cache-control": "no-store" } })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return Response.json({ error: `Couldn't run the backtest: ${message}` }, { status: 502 })
  }
}

export const config: Config = { path: "/api/backtest" }
