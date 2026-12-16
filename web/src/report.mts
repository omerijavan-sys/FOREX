// report.mts - the backtest replay and the trial report (the online version of trial_report.py).
// The criteria are copied from TRIAL.md (Trial 3, set 2026-12-16 before it started).
// The trial report checks the LIVE strategy (V4-C, src/live.mts). replay() below is V1's, kept for
// the backtest page.

import { WINDOW, type Candle } from "./strategy.mts"
import { runTick } from "./tick.mts"
import { equity, newState, type BotState, type TradeRow } from "./trader.mts"
import { replayLive } from "./live.mts"

const DAY_MS = 86_400_000
const MIN_MS = 60_000
const STEP_MS = 5 * MIN_MS // The bot runs every 5 minutes
const CANDLE_MS = 15 * MIN_MS // Strategy candles

// --- Criteria from TRIAL.md (change only as TRIAL.md allows) ---
const MIN_DAYS = 90
const MIN_TRADES = 15
const MATCH_MINUTES = 15
const MATCH_PCT_POINTS = 3
const MAX_LOSS_PCT = 3
const MAX_DRAWDOWN_PCT = 20
const FAIL_BALANCE_FRACTION = 0.85
const FAIL_LOSS_PCT = 5

export type ReplayResult = { state: BotState; steps: number; lastStepMs: number; lastPrice: number; ret: number }

// Replay V1 (the live strategy until 2026-12-16) over the past: a fresh $1000 wallet, the SAME runTick the live bot uses,
// one round per finished 5-minute candle from fromMs onwards.
// c15 must start at least 100 candles (25 hours) before fromMs; c5 must cover fromMs onwards.
export function replay(c15: Candle[], c5: Candle[], fromMs: number): ReplayResult {
  const state = newState()
  let j = 0 // c15[0..j-1] are the 15-minute candles finished by the current step
  let steps = 0, lastStepMs = fromMs, lastPrice = 0
  for (const bar of c5) {
    const t = bar.time + STEP_MS // The moment this 5-minute candle finished = when the live round runs
    if (t < fromMs) continue
    while (j < c15.length && c15[j].time + CANDLE_MS <= t) j++
    if (j < WINDOW) continue // Not enough history yet
    runTick(state, true, c15.slice(j - WINDOW, j), bar.close, new Date(t))
    steps++
    lastStepMs = t
    lastPrice = bar.close
  }
  const ret = (equity(state, lastPrice || null) / state.starting_balance - 1) * 100
  return { state, steps, lastStepMs, lastPrice, ret }
}

export function toMs(text: string): number {
  return Date.parse(text.replace(" ", "T") + "Z")
}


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
  backtest: { expected: TradeRow[]; return_pct: number } | null
}

export type ReportData = { c1h: Candle[]; c5: Candle[] }

// Build the trial report. `data` = candles covering the trial (see api.mts), or null if Binance was unreachable.
export function buildReport(state: BotState, data: ReportData | null, nowMs: number, price: number | null): Report {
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
  if (data) {
    // The live round at time T trades on the 5-minute candle that finished at T, so start there
    const result = replayLive(data.c1h, data.c5, Math.floor(startMs / STEP_MS) * STEP_MS)
    if (result.steps > 0) {
      // Live trades made from candles the replay has also seen
      const cutoff = result.lastStepMs + STEP_MS
      const expected = result.state.trades
      const actual = rows.filter((r) => toMs(r.time) < cutoff)
      const tooRecent = rows.length - actual.length
      problems = []
      for (let k = 0; k < Math.max(expected.length, actual.length); k++) {
        const exp = expected[k], act: TradeRow | undefined = actual[k]
        if (!exp) problems.push(`Live ${act.action} at ${act.time} ($${(+act.price).toFixed(0)}): the backtest made no such trade`)
        else if (!act) problems.push(`Backtest ${exp.action} at ${exp.time} ($${(+exp.price).toFixed(0)}): the live bot missed it (was it paused?)`)
        else if (act.action !== exp.action || Math.abs(toMs(act.time) - toMs(exp.time)) > MATCH_MINUTES * MIN_MS)
          problems.push(`Live ${act.action} at ${act.time} vs backtest ${exp.action} at ${exp.time}`)
      }
      const gap = Math.abs(ret - result.ret)
      if (gap > MATCH_PCT_POINTS)
        problems.push(`Live return ${ret.toFixed(1)}% vs backtest ${result.ret.toFixed(1)}% (a ${gap.toFixed(1)}-point gap; the limit is ${MATCH_PCT_POINTS})`)
      backtest = { expected, return_pct: result.ret }
      matchDetail = `${actual.length} live vs ${expected.length} backtest trades; return ${ret.toFixed(1)}% live vs ${result.ret.toFixed(1)}% backtest`
      if (tooRecent) matchDetail += ` (${tooRecent} trade(s) from the last few minutes not compared yet)`
    }
  }

  const criteria: Report["criteria"] = [
    { label: `1. ${MIN_DAYS} days and ${MIN_TRADES} trades`, status: days >= MIN_DAYS && closed >= MIN_TRADES ? "PASS" : "NOT YET",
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
