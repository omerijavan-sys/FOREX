// api.mts - what the dashboard talks to. PAPER TRADING ONLY.
//
//   GET  /api/status       everything the dashboard shows
//   POST /api/control      {"action":"run"} keeps the bot running; {"action":"pause","password":"..."} pauses it
//   GET  /api/state.json   the wallet in the same format as the Python bot's state.json
//   GET  /api/trades.csv   the trade log in the same format as the Python bot's trades.csv

import type { Config } from "@netlify/functions"
import { getStore } from "@netlify/blobs"
import { createHash, timingSafeEqual } from "node:crypto"
import { getCandlesRange, getClosedCandles, getCurrentPrice } from "../../src/binance.mts"
import { LIVE_POSITION_FRACTION, LIVE_STRATEGY_ID, LIVE_WINDOW, newLiveState } from "../../src/live.mts"
import { PULLBACK_RSI_LOW, PULLBACK_RSI_TRIGGER, pullbackState } from "../../src/v4/entries.mts"
import { V4_EXITS, type V4State } from "../../src/v4/tick.mts"
import { buildReport, toMs } from "../../src/report.mts"
import { equity, stamp } from "../../src/trader.mts"

const STEP_MS = 5 * 60_000
type Control = { running: boolean; changed_at: string | null }

const store = () => getStore({ name: "bot", consistency: "strong" })

const HOUR_MS = 3_600_000

async function load(): Promise<[V4State, Control]> {
  const s = store()
  let state = ((await s.get("state", { type: "json" })) as V4State | null) ?? newLiveState()
  // A wallet from an older strategy is archived by the next bot round; until then show a fresh one
  if (state.strategy !== LIVE_STRATEGY_ID) state = newLiveState()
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
    const candles = await getClosedCandles("1h", LIVE_WINDOW, now)
    const newest = candles[candles.length - 1]
    price = await getCurrentPrice().catch(() => newest.close)
    const pb = pullbackState(candles)
    const p = state.position
    const coolingDown = state.cooldown_until != null && now < state.cooldown_until
    market = {
      price,
      last_close: newest.close,
      last_close_at: stamp(new Date(newest.time + HOUR_MS)),
      next_close_at: stamp(new Date(newest.time + 2 * HOUR_MS)),
      ema200: pb.ema200,
      above_ema200: pb.above_ema200,
      ema200_gap_pct: (pb.close / pb.ema200 - 1) * 100,
      rsi: pb.rsi,
      rsi_lowest_in_dip: pb.rsi_lowest_in_dip,
      rsi_low: PULLBACK_RSI_LOW,
      rsi_trigger: PULLBACK_RSI_TRIGGER,
      // in_trade / waiting_for_cross (RSI has been below 35) / waiting_for_dip
      rsi_state: p ? "in_trade" : pb.state,
      buy_signal_on_last_candle: pb.buy_signal,
      cooling_down: coolingDown,
      cooldown_until: coolingDown ? stamp(new Date(state.cooldown_until!)) : null,
      trade: p ? {
        stop_price: p.stop_loss,
        trailing: !!state.trailing,
        high_since_entry: state.high_since_entry,
        trail_starts_at: p.entry_price * (1 + V4_EXITS.trail_start_pct),
        hard_stop: p.entry_price * (1 - V4_EXITS.stop_loss_pct),
      } : null,
      rules: { ...V4_EXITS, position_fraction: LIVE_POSITION_FRACTION },
    }
  } catch (error) {
    marketError = error instanceof Error ? error.message : String(error)
  }
  // The trial report replays the backtest over the trial's dates: 1-hour candles from 602 hours
  // before the start (for EMA 200), and every 5-minute candle since the start
  let reportData = null
  if (state.started_at) {
    const startMs = toMs(state.started_at)
    reportData = await Promise.all([
      getCandlesRange("1h", startMs - (LIVE_WINDOW + 2) * HOUR_MS, now),
      getCandlesRange("5m", Math.floor(startMs / STEP_MS) * STEP_MS - STEP_MS, now),
    ]).then(([c1h, c5]) => ({ c1h, c5 })).catch(() => null)
  }
  const report = buildReport(state, reportData, now, price)
  return Response.json(
    {
      now: stamp(new Date(now)),
      strategy: state.strategy,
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
  const { strategy, starting_balance, balance, position, closed_pnls, last_acted_candle, started_at, saved_at } = state
  const body = { strategy, starting_balance, balance, position, closed_pnls, last_acted_candle, started_at, saved_at }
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
