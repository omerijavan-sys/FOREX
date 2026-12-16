// report.mts - the backtest replay (port of trend_test.run, strategy S2) and the trial report
// (port of trial_report.py). The criteria are copied from TRIAL.md (fixed 2026-12-16).

import { getSignal, stopPrice, type Candle } from "./strategy.mts"
import { equity, FEE_PCT, RISK_PER_TRADE, type BotState, type TradeRow } from "./trader.mts"

const DAY_MS = 86_400_000
const START = 1000

// --- Criteria from TRIAL.md (change only as TRIAL.md allows, and keep trial_report.py in step) ---
const MIN_DAYS = 365
const MIN_TRADES = 6
const MATCH_DAYS = 1
const MATCH_PCT_POINTS = 3
const MAX_LOSS_PCT = 3
const MAX_DRAWDOWN_PCT = 20
const FAIL_BALANCE_FRACTION = 0.85
const FAIL_LOSS_PCT = 5

export type ReplayTrade = { action: "BUY" | "SELL"; time: number; price: number; reason: string; pnl?: number }

// Replay the strategy over candles[start..end-1] with a fresh $1000 (exactly like trend_test.run "S2")
export function replay(candles: Candle[], start: number, end: number) {
  const closes = candles.map((c) => c.close)
  let cash = START, qty = 0, cost = 0
  let stop: number | null = null
  const pnls: number[] = []
  const log: ReplayTrade[] = []

  const sellAt = (price: number, when: number, reason: string) => {
    const cashBack = qty * price * (1 - FEE_PCT)
    pnls.push(cashBack - cost)
    log.push({ action: "SELL", time: when, price, reason, pnl: cashBack - cost })
    cash += cashBack
    qty = 0; cost = 0; stop = null
  }

  for (let i = start; i < end; i++) {
    const c = candles[i]
    const closeTime = c.time + DAY_MS
    if (qty && stop && c.low <= stop) {
      sellAt(Math.min(stop, c.open), c.time, "STOP_LOSS")
    } else {
      const window = candles.slice(Math.max(0, i - 30), i + 1)
      const signal = getSignal(window, qty > 0)
      if (signal === "BUY") {
        const stopDistance = closes[i] - stopPrice(window, closes[i])
        const spend = Math.min(cash, (cash * RISK_PER_TRADE) / (stopDistance / closes[i]))
        cost = spend
        qty = (spend * (1 - FEE_PCT)) / closes[i]
        cash -= spend
        stop = closes[i] - stopDistance
        log.push({ action: "BUY", time: closeTime, price: closes[i], reason: "BUY" })
      } else if (signal === "SELL") {
        sellAt(closes[i], closeTime, "SELL")
      }
    }
  }
  if (qty) sellAt(closes[end - 1], candles[end - 1].time + DAY_MS, "END")
  return { final: cash, ret: (cash / START - 1) * 100, trades: pnls.length, log }
}

export function toMs(text: string): number {
  return Date.parse(text.replace(" ", "T") + "Z")
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

type Status = "PASS" | "NOT YET" | "FAIL" | "UNKNOWN"
export type Report = {
  started_at: string | null
  days: number
  equity: number
  return_pct: number
  criteria: { label: string; status: Status; detail: string }[]
  alarms: string[]
  verdict: "NOT STARTED" | "IN PROGRESS" | "PASSED" | "FAILED" | "STOP"
  verdict_text: string
  backtest: { expected: ReplayTrade[]; return_pct: number } | null
}

// Build the trial report. `candles` = finished daily candles from ~45 days before the start (or null if offline).
export function buildReport(state: BotState, candles: Candle[] | null, nowMs: number, price: number | null): Report {
  if (!state.started_at) {
    return {
      started_at: null, days: 0, equity: state.balance, return_pct: 0, criteria: [], alarms: [],
      verdict: "NOT STARTED", verdict_text: "The trial starts with the bot's first round while it's running.",
      backtest: null,
    }
  }
  const startMs = toMs(state.started_at)
  const rows = state.trades.filter((r) => toMs(r.time) >= startMs)
  const start = state.starting_balance
  const eq = equity(state, price)
  const ret = (eq / start - 1) * 100
  const days = (nowMs - startMs) / DAY_MS

  // Losses as % of the account when each trade was opened, and the account after each closed trade
  const lossPcts: number[] = []
  const points = [start]
  for (const r of rows) {
    if (r.action !== "SELL") continue
    const pnl = +r.pnl_usd, after = +r.balance_after
    lossPcts.push(Math.max(0, (-pnl / (after - pnl)) * 100))
    points.push(after)
  }
  points.push(eq)
  let peak = points[0], maxDd = 0
  for (const v of points) { peak = Math.max(peak, v); maxDd = Math.max(maxDd, ((peak - v) / peak) * 100) }
  const worstLoss = lossPcts.length ? Math.max(...lossPcts) : 0
  const closed = lossPcts.length

  // Criterion 2: replay the backtest over the trial's dates and compare trade by trade
  let problems: string[] | null = null
  let backtest: Report["backtest"] = null
  let matchDetail = "couldn't check (Binance unreachable)"
  if (candles && candles.length) {
    let first = -1
    candles.forEach((c, i) => { if (c.time + DAY_MS <= startMs) first = i })
    if (first >= 30) {
      const result = replay(candles, first, candles.length)
      const cutoff = candles[candles.length - 1].time + DAY_MS
      const expected = result.log.filter((t) => t.reason !== "END")
      const actual = rows.filter((r) => toMs(r.time) < cutoff)
      const tooRecent = rows.length - actual.length
      problems = []
      for (let k = 0; k < Math.max(expected.length, actual.length); k++) {
        const exp = expected[k], act: TradeRow | undefined = actual[k]
        if (!exp) problems.push(`Live ${act.action} on ${act.time.slice(0, 10)} at $${(+act.price).toFixed(0)}: the backtest made no such trade`)
        else if (!act) problems.push(`Backtest ${exp.action} on ${day(exp.time)} at $${exp.price.toFixed(0)}: the live bot missed it (was it paused?)`)
        else if (act.action !== exp.action || Math.abs(toMs(act.time) - exp.time) > (MATCH_DAYS + 0.05) * DAY_MS)
          problems.push(`Live ${act.action} on ${act.time.slice(0, 10)} vs backtest ${exp.action} on ${day(exp.time)}`)
      }
      const gap = Math.abs(ret - result.ret)
      if (gap > MATCH_PCT_POINTS)
        problems.push(`Live return ${ret.toFixed(1)}% vs backtest ${result.ret.toFixed(1)}% (a ${gap.toFixed(1)}-point gap; the limit is ${MATCH_PCT_POINTS})`)
      backtest = { expected, return_pct: result.ret }
      matchDetail = `${actual.length} live vs ${expected.length} backtest trades; return ${ret.toFixed(1)}% live vs ${result.ret.toFixed(1)}% backtest`
      if (tooRecent) matchDetail += ` (${tooRecent} trade(s) from today not compared yet)`
    }
  }

  const criteria: Report["criteria"] = [
    { label: "1. 12 months and 6 trades", status: days >= MIN_DAYS && closed >= MIN_TRADES ? "PASS" : "NOT YET",
      detail: `day ${Math.floor(days)} of ${MIN_DAYS}, ${closed} of ${MIN_TRADES} closed trades` },
    { label: "2. Matches the backtest", status: problems === null ? "UNKNOWN" : problems.length ? "FAIL" : "PASS", detail: matchDetail },
    { label: "3. Balance at or above start", status: eq >= start ? "PASS" : "NOT YET",
      detail: `$${eq.toFixed(2)} now (${ret >= 0 ? "+" : ""}${ret.toFixed(1)}%)${state.position ? ", incl. open trade" : ""}` },
    { label: "4. No loss bigger than 3%", status: worstLoss <= MAX_LOSS_PCT ? "PASS" : "FAIL",
      detail: `worst single loss ${worstLoss.toFixed(1)}% of the balance` },
    { label: "5. Drop no deeper than 20%", status: maxDd <= MAX_DRAWDOWN_PCT ? "PASS" : "FAIL",
      detail: `worst drop ${maxDd.toFixed(1)}% (closed trades and today's value)` },
  ]

  const alarms: string[] = []
  if (eq < start * FAIL_BALANCE_FRACTION) alarms.push(`Balance $${eq.toFixed(2)} is below $${(start * FAIL_BALANCE_FRACTION).toFixed(0)}`)
  if (maxDd > MAX_DRAWDOWN_PCT) alarms.push(`Drop of ${maxDd.toFixed(1)}% is deeper than ${MAX_DRAWDOWN_PCT}%`)
  if (worstLoss > FAIL_LOSS_PCT) alarms.push(`A single loss of ${worstLoss.toFixed(1)}% is bigger than ${FAIL_LOSS_PCT}%`)
  if (problems) alarms.push(...problems)

  const statuses = criteria.map((c) => c.status)
  let verdict: Report["verdict"], text: string
  if (alarms.length) { verdict = "STOP"; text = "Stop the trial and investigate: a fail-early condition from TRIAL.md happened." }
  else if (statuses.includes("FAIL")) { verdict = "FAILED"; text = "The trial can no longer pass. Per TRIAL.md the strategy goes back to testing; the criteria don't get loosened." }
  else if (statuses.every((s) => s === "PASS")) { verdict = "PASSED"; text = "Passed every criterion. Real money may now be DISCUSSED, not used: that's a separate, explicit decision (CLAUDE.md, Rule #1)." }
  else { verdict = "IN PROGRESS"; text = "Nothing has gone wrong. Keep the bot running." + (statuses.includes("UNKNOWN") ? " (The backtest comparison couldn't run this time.)" : "") }

  return { started_at: state.started_at, days, equity: eq, return_pct: ret, criteria, alarms, verdict, verdict_text: text, backtest }
}
