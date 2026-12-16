// strategy.mts - the 20-day breakout strategy, a line-for-line port of strategy.py.
//
// PAPER TRADING ONLY: this file just returns a word and a stop price. It never places an order.
//
// Rules (standard textbook settings, fixed before testing, not tuned):
//   BUY  -> not holding, and today's close is ABOVE the highest high of the previous 20 days
//   SELL -> holding, and today's close is BELOW the lowest low of the previous 10 days
//   HOLD -> anything else
//   STOP -> 2 x ATR(20) below the entry (ATR = the typical daily price range over 20 days)

export type Candle = { time: number; open: number; high: number; low: number; close: number }
export type Signal = "BUY" | "SELL" | "HOLD"

export const BREAKOUT_DAYS = 20 // Buy when price beats the highest high of this many previous days
export const EXIT_DAYS = 10 // Sell when price drops below the lowest low of this many previous days
export const ATR_DAYS = 20 // How many days to average the daily range over
export const ATR_MULTIPLE = 2 // The stop sits this many "typical daily ranges" below the entry

// We need the previous 20 days plus today, plus one more day for the first ATR range
export const MIN_CANDLES = Math.max(BREAKOUT_DAYS, ATR_DAYS) + 2

// Average True Range: the typical daily price range over the last `days` candles
export function atr(candles: Candle[], days = ATR_DAYS): number {
  let total = 0
  for (let k = candles.length - days; k < candles.length; k++) {
    const { high, low } = candles[k]
    const prevClose = candles[k - 1].close
    // The true range also counts overnight jumps: the biggest of these three distances
    total += Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose))
  }
  return total / days
}

// [highest high of the previous 20 days, lowest low of the previous 10 days],
// NOT counting the newest candle (the one being judged)
export function breakoutLevels(candles: Candle[]): [number, number] {
  const previous20 = candles.slice(-1 - BREAKOUT_DAYS, -1)
  const previous10 = candles.slice(-1 - EXIT_DAYS, -1)
  return [Math.max(...previous20.map((c) => c.high)), Math.min(...previous10.map((c) => c.low))]
}

// "BUY", "SELL" or "HOLD" for the newest finished candle
export function getSignal(candles: Candle[], holding: boolean): Signal {
  if (candles.length < MIN_CANDLES) return "HOLD"
  const close = candles[candles.length - 1].close
  const [high20, low10] = breakoutLevels(candles)
  if (!holding && close > high20) return "BUY"
  if (holding && close < low10) return "SELL"
  return "HOLD"
}

// Where to put the stop loss for a trade bought at entryPrice: 2 x ATR below it
export function stopPrice(candles: Candle[], entryPrice: number): number {
  return entryPrice - ATR_MULTIPLE * atr(candles)
}
