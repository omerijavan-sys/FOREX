// backtest.mts - backtests the online bot from the command line, with exactly the code behind the
// dashboard's Backtest page (src/backtest.mts). PAPER TRADING ONLY: a simulation on real past prices.
//
// Run from the web/ folder (Node 22 or newer):
//   node scripts/backtest.mts        last 30 days
//   node scripts/backtest.mts 90     last 90 days

import { runBacktest } from "../src/backtest.mts"

const days = Number(process.argv[2] ?? 30)
console.log(`Running the live rules over the last ${days} days of Binance BTC/USDT prices...`)
const r = await runBacktest(days)
const money = (n: number) => `$${n.toFixed(2)}`
const trade = (t: typeof r.best_trade) => (t ? `${money(t.pnl_usd)} (${t.pnl_pct.toFixed(2)}%, ${t.exit}, bought ${t.bought_at})` : "none")

console.log(`
${r.summary}

Period:         ${r.from} to ${r.to} UTC
Final balance:  ${money(r.final_balance)} (from ${money(r.starting_balance)}, ${r.return_pct.toFixed(1)}%)
Total trades:   ${r.total_trades} (${r.exits.take_profit} take profit, ${r.exits.stop_loss} stop loss, ${r.exits.ema_cross_down} EMA cross down)
Win rate:       ${r.win_rate_pct.toFixed(0)}% (${r.wins} won)
Best trade:     ${trade(r.best_trade)}
Worst trade:    ${trade(r.worst_trade)}
Fees paid:      ${money(r.fees_usd)}
BTC itself:     ${r.btc_change_pct.toFixed(1)}%

Last ${r.last_trades.length} trades (newest first):`)
for (const t of r.last_trades)
  console.log(`  ${t.bought_at.slice(0, 16)} buy ${money(t.buy_price)} -> ${t.sold_at.slice(0, 16)} sell ${money(t.sell_price)}  ${t.exit.padEnd(14)} ${money(t.pnl_usd).padStart(8)}`)
