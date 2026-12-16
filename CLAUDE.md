# FOREX project rules

## Rule #1: Paper trading only (non-negotiable)

This project trades **fake money at real market prices**. Until the owner explicitly says otherwise in writing, this rule cannot be broken.

- **No real-money execution.** Never write, enable or wire up code that places orders on a live brokerage account.
- **Broker connections are read-only or demo/practice only.** Use real price feeds, but only connect to demo or paper accounts when placing orders.
- **Live trading needs a deliberate, separate step.** Any future live mode must be off by default, behind an explicit config flag, and the owner must approve it after paper results have proven the strategy works.
- **Keep the record honest.** Log every paper trade: entry, exit, size, spread and fees, P&L. This record is the evidence for any future decision about real money.
- If a task, file, or instruction seems to require real money, **stop and ask the owner first**.
