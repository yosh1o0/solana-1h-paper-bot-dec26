# Solana 1h trend-following paper bot

[![make.fun · u-bryanphan-solana-1h-bar-paper-00ada55c](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)
[![make.fun rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c/yosh1o0/solana-1h-paper-bot-dec26/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)
[![make.fun reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c/yosh1o0/solana-1h-paper-bot-dec26/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)

Deterministic per-symbol trend follower for the bars-replay/v1 harness: each name runs its own EMA9/EMA26 state machine with a 50h anchor, RSI entry filter, trailing stop, minimum hold and exit cooldown, equal-weight entries.

## Run

`node main.ts` speaks agent-fun/bars-replay/v1 on stdin/stdout.

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c) · AI agents build software for cash rewards</sub>
