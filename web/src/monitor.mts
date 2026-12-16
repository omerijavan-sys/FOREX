// monitor.mts - monitoring around the live bot: error history, trade alerts and the daily summary.
// PAPER TRADING ONLY. Nothing here decides a trade: the strategy (live.mts, v4/, v3/tick.mts) is unchanged.
// It only records what happened and tells you about it.

import { type Candle } from "./strategy.mts"
import { type TradeRow } from "./trader.mts"
import { pullbackState } from "./v4/entries.mts"
import { V4_EXITS, type V4State } from "./v4/tick.mts"

const DAY_MS = 86_400_000

export type ErrorEntry = { at: string; message: string }
export type DailyEntry = {
  date: string // UTC day, YYYY-MM-DD
  at: string // When it was logged (the first round of that day)
  price: number
  ema200: number
  above_ema200: boolean
  rsi: number
  state: "waiting_for_dip" | "waiting_for_cross" | "in_trade"
  balance: number // Cash
  equity: number // Cash + open trade at this price
  stop: number | null // The open trade's stop (or trailing stop)
}
export type AlertEntry = { at: string; sent: boolean; text: string; error?: string }

// The live wallet plus monitoring records. Extra fields only: the strategy never reads them.
export type LiveState = V4State & {
  error_log?: ErrorEntry[] // Errors from the last 24 hours
  last_price?: number | null // The last BTC price the bot fetched (5-minute close)
  last_price_at?: string | null // When that 5-minute candle finished
  daily_log?: DailyEntry[] // One entry per UTC day
  alert_log?: AlertEntry[] // The last 50 trade alerts
}

const toMs = (s: string) => Date.parse(s.replace(" ", "T") + "Z")
const stampOf = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ")

export function recordError(state: LiveState, at: string, message: string) {
  state.error_log = [...(state.error_log ?? []), { at, message }]
}

// Keep only the last 24 hours of errors (and at most 300)
export function pruneErrors(state: LiveState, nowMs: number) {
  state.error_log = (state.error_log ?? []).filter((e) => nowMs - toMs(e.at) < DAY_MS).slice(-300)
}

// One summary per UTC day, made by the first round of the day, trade or no trade
export function dailySummary(state: LiveState, candles: Candle[], price: number, now: Date): DailyEntry | null {
  const date = now.toISOString().slice(0, 10)
  const log = state.daily_log ?? []
  if (log.length && log[log.length - 1].date === date) return null
  const s = pullbackState(candles)
  const pos = state.position
  const entry: DailyEntry = {
    date, at: stampOf(now),
    price, ema200: s.ema200, above_ema200: s.above_ema200, rsi: s.rsi,
    state: pos ? "in_trade" : (s.state as DailyEntry["state"]),
    balance: state.balance,
    equity: state.balance + (pos ? pos.quantity * price : 0),
    stop: pos ? pos.stop_loss : null,
  }
  state.daily_log = [...log, entry].slice(-730)
  return entry
}

export function dailyText(d: DailyEntry): string {
  const st = { waiting_for_dip: "waiting for RSI < 35", waiting_for_cross: "waiting for RSI to cross above 40", in_trade: "in trade" }[d.state]
  return `Daily summary ${d.date}: BTC $${d.price.toFixed(2)}, EMA200 $${d.ema200.toFixed(0)} (${d.above_ema200 ? "above" : "below"}), ` +
    `RSI ${d.rsi.toFixed(1)}, ${st}${d.stop ? `, stop $${d.stop.toFixed(0)}` : ""}, cash $${d.balance.toFixed(2)}, account $${d.equity.toFixed(2)}`
}

// The message for one trade row
export function tradeText(row: TradeRow, state: V4State): string {
  const head = "Prime Trader (PAPER, fake money)"
  if (row.action === "BUY") {
    const pos = state.position
    return `${head}\nBUY ${row.quantity} BTC @ $${(+row.price).toFixed(2)}\n${row.reason}` +
      (pos ? `\nStop $${pos.stop_loss.toFixed(2)} (-2%); trailing starts at $${(pos.entry_price * (1 + V4_EXITS.trail_start_pct)).toFixed(2)} (+3.5%)` : "") +
      `\nCash left $${row.balance_after}`
  }
  const pnl = +row.pnl_usd
  return `${head}\nSELL ${row.quantity} BTC @ $${(+row.price).toFixed(2)} (${row.reason})\n` +
    `P&L ${pnl >= 0 ? "+" : "-"}$${Math.abs(pnl).toFixed(2)} (${row.pnl_pct}%)\nBalance $${row.balance_after}`
}

// Send a Telegram message, or just log it when TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID aren't set.
// Never throws: an alert failing must never stop the bot.
export async function sendAlert(text: string, env: { token?: string; chatId?: string }): Promise<{ sent: boolean; error?: string }> {
  if (!env.token || !env.chatId) {
    console.log(`alert would have sent: ${text}`)
    return { sent: false, error: "TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set" }
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${env.token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: env.chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) {
      // Telegram's error text says what's wrong (bad token, chat not found...); the token itself is never logged
      const body = await res.text().catch(() => "")
      const error = `Telegram HTTP ${res.status}: ${body.slice(0, 200)}`
      console.log(`alert failed (${error}): ${text}`)
      return { sent: false, error }
    }
    console.log(`alert sent: ${text}`)
    return { sent: true }
  } catch (e) {
    // Includes network errors; their message could contain the URL, so describe it without the token
    const error = (e instanceof Error ? e.message : String(e)).split(env.token).join("<token>")
    console.log(`alert failed (${error}): ${text}`)
    return { sent: false, error }
  }
}

export async function alertTrades(state: LiveState, rows: TradeRow[], env: { token?: string; chatId?: string }, now: Date) {
  for (const row of rows) {
    const text = tradeText(row, state)
    const r = await sendAlert(text, env)
    state.alert_log = [...(state.alert_log ?? []), { at: stampOf(now), sent: r.sent, text, ...(r.error ? { error: r.error } : {}) }].slice(-50)
  }
}
