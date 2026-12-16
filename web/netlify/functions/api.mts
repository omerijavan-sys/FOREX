// api.mts - what the dashboard talks to. PAPER TRADING ONLY.
//
//   GET  /api/status       everything the dashboard shows
//   POST /api/control      {"action":"run"} keeps the bot running; {"action":"pause","password":"..."} pauses it
//   GET  /api/state.json   the wallet in the same format as the Python bot's state.json
//   GET  /api/trades.csv   the trade log in the same format as the Python bot's trades.csv

import type { Config } from "@netlify/functions"
import { getStore } from "@netlify/blobs"
import { createHash, timingSafeEqual } from "node:crypto"
import { getCandlesSince, getClosedCandles, getCurrentPrice } from "../../src/binance.mts"
import { breakoutLevels, getSignal } from "../../src/strategy.mts"
import { buildReport, toMs } from "../../src/report.mts"
import { equity, newState, stamp, type BotState } from "../../src/trader.mts"

const DAY_MS = 86_400_000
type Control = { running: boolean; changed_at: string | null }

const store = () => getStore({ name: "bot", consistency: "strong" })

async function load(): Promise<[BotState, Control]> {
  const s = store()
  const state = ((await s.get("state", { type: "json" })) as BotState | null) ?? newState()
  const control = ((await s.get("control", { type: "json" })) as Control | null) ?? { running: false, changed_at: null }
  return [state, control]
}

function passwordOk(given: unknown): boolean {
  const expected = Netlify.env.get("CONTROL_PASSWORD")
  if (!expected || typeof given !== "string") return false
  // Compare hashes in constant time, so the check doesn't leak how close a guess was
  const a = createHash("sha256").update(given).digest()
  const b = createHash("sha256").update(expected).digest()
  return timingSafeEqual(a, b)
}

async function status(): Promise<Response> {
  const [state, control] = await load()
  const now = Date.now()
  let price: number | null = null
  let market: Record<string, unknown> | null = null
  let marketError: string | null = null
  try {
    const candles = await getClosedCandles()
    price = await getCurrentPrice().catch(() => candles[candles.length - 1].close)
    const [high20, low10] = breakoutLevels(candles)
    market = {
      price,
      last_close: candles[candles.length - 1].close,
      buy_above: high20,
      exit_below: low10,
      signal: getSignal(candles, !!state.position),
    }
  } catch (error) {
    marketError = error instanceof Error ? error.message : String(error)
  }
  // The trial report replays the backtest over the trial's dates (needs ~45 days before the start)
  let reportCandles = null
  if (state.started_at) {
    reportCandles = await getCandlesSince(toMs(state.started_at) - 45 * DAY_MS, now).catch(() => null)
  }
  const report = buildReport(state, reportCandles, now, price)
  return Response.json(
    {
      now: stamp(new Date(now)),
      control,
      market,
      market_error: marketError,
      wallet: {
        starting_balance: state.starting_balance,
        cash: state.balance,
        equity: equity(state, price),
        position: state.position,
        closed_trades: state.closed_pnls.length,
        wins: state.closed_pnls.filter((p) => p > 0).length,
      },
      trades: state.trades,
      health: {
        last_tick_at: state.last_tick_at,
        last_tick_note: state.last_tick_note,
        last_error: state.last_error,
        last_error_at: state.last_error_at,
      },
      report,
    },
    { headers: { "cache-control": "no-store" } },
  )
}

async function setControl(req: Request): Promise<Response> {
  let body: any = {}
  try { body = await req.json() } catch { /* empty body */ }
  const [, control] = await load()
  if (body.action === "run") {
    // Anyone may switch it ON: that can't hurt the trial
    control.running = true
  } else if (body.action === "pause") {
    // Switching it OFF needs the password, so a stranger with the link can't stop the trial
    if (!passwordOk(body.password)) return Response.json({ error: "Wrong password." }, { status: 403 })
    control.running = false
  } else {
    return Response.json({ error: 'Use {"action":"run"} or {"action":"pause"}.' }, { status: 400 })
  }
  control.changed_at = stamp(new Date())
  await store().setJSON("control", control)
  return Response.json({ control })
}

async function stateFile(): Promise<Response> {
  const [state] = await load()
  const { starting_balance, balance, position, closed_pnls, last_acted_candle, started_at, saved_at } = state
  const body = { starting_balance, balance, position, closed_pnls, last_acted_candle, started_at, saved_at }
  return new Response(JSON.stringify(body, null, 2), {
    headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="state.json"' },
  })
}

async function tradesFile(): Promise<Response> {
  const [state] = await load()
  const cols = ["time", "action", "price", "quantity", "reason", "pnl_usd", "pnl_pct", "balance_after"] as const
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const lines = [cols.join(","), ...state.trades.map((t) => cols.map((c) => cell(t[c])).join(","))]
  return new Response(lines.join("\r\n") + "\r\n", {
    headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="trades.csv"' },
  })
}

export default async (req: Request) => {
  const path = new URL(req.url).pathname
  try {
    if (path === "/api/status" && req.method === "GET") return await status()
    if (path === "/api/control" && req.method === "POST") return await setControl(req)
    if (path === "/api/state.json") return await stateFile()
    if (path === "/api/trades.csv") return await tradesFile()
    return Response.json({ error: "Not found" }, { status: 404 })
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 })
  }
}

export const config: Config = { path: ["/api/status", "/api/control", "/api/state.json", "/api/trades.csv"] }
