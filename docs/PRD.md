# Breakwater PRD -- circuit-guarded stock autopilot on X Layer

Nov 21, 2026 · @Ananya

## TL;DR

Breakwater is a one-click autopilot for tokenized US stocks (xStocks) on X Layer. Every buy, borrow and deleverage is approved by TapeOut guard circuits that no backend can change.

- **Autopilot:** set a USDC amount, a basket and a cadence once. Buys run on schedule.
- **Idle yield:** cash waiting for the next buy sits in Morpho's USDC vault.
- **Cash out without selling:** borrow USDC against your stocks, with an opt-in Boost capped at 1.3x.
- **Breakwater guard:** on-chain circuits enforce LTV caps, oracle freshness and a market-hours rule that deleverages before weekends and holidays, when tokenized stocks can gap.

**The wedge:** the only stock-lending app whose risk rules are verifiable on-chain logic, not a promise in a FAQ. TapeOut is the product's brain, not a sticker, which is what the Innovation and Ecosystem Integration criteria reward.

**Hackathon:** X Layer TapeOut Accelerate (Build X series). Submission due Dec 7, 2026, 23:59 UTC. Team target: submit Dec 6.

## Problem and target users

Non-US retail users already hold stablecoins and want US stocks. The on-chain pieces now exist on X Layer, but stitching them together is manual, and borrowing against stocks hides a weekend-gap risk that most users can't see.

| Persona | Who | Job to be done | Pain today |
| --- | --- | --- | --- |
| Salary stacker | 22 to 35, in India, SEA, LATAM or Africa, saves in USDT or USDC, uses OKX Wallet | Put a fixed amount into US stocks every week without thinking | Manual buys, timing anxiety, idle cash earns nothing between buys |
| Don't-sell holder | Already holds NVDAx, TSLAx or SPYx | Get cash for an expense without exiting the position | Morpho borrowing is expert UX; liquidation price and weekend risk are opaque |
| Boost seeker | Wants a bit more exposure than their cash allows | Modest leverage on a long-term basket | Self-looping is easy to overdo, and a Monday-open gap can liquidate before anyone reacts |

**Why now**

- **xStocks supply is real on X Layer.** Tokenized equities went live June 15, 2026, and reached close to $200M in assets under management by Oct 16 ([Crypto Briefing](https://cryptobriefing.com/x-layer-tokenized-stocks-32m-market-cap/)).
- **Lending rails exist.** Morpho launched on X Layer with a Gauntlet-managed USDC vault and xStocks as collateral, plus $200,000 of incentives for xStocks collateral ([HokaNews](https://www.hokanews.com/2026/11/morpho-launches-on-okxs-x-layer-with.html)). Aave has been live on X Layer since March 30, 2026 ([The Block](https://www.theblock.co/news/business/2026-03-30-aave-goes-live-okx-x-layer-395594)).
- **The weekend gap is the open problem.** Chainlink launched 24/7 pricing for tokenized stocks on Oct 29, 2026, but it improves price continuity without removing basis risk at market open ([CoinStats](https://coinstats.app/news/eacc284fcf9e9861099ac3193f3d730b7250ce63ee200a66b52186482056ec3b_Chainlink-Launches-247-Pricing-for-Tokenized-Stocks-as-Aave-Addresses-Weekend-Risk/)). A product that manages that risk visibly has a real reason to exist.

**Not for:** US persons. xStocks are offered only to eligible participants, so the app geofences and says so up front.

## Hackathon fit

Every rule and judging criterion maps to a shipped feature, so nothing in the submission is bolted on. Rules from the [Build X Series page](https://web3.okx.com/xlayer/build-x-series).

| Rule or criterion | What it asks | How Breakwater meets it |
| --- | --- | --- |
| Chain rule | Use TapeOut circuits, contracts or onchain data on X Layer, or run on X Layer DeWEB | Four guard circuits on a TapeOut processor on X Layer; every risk-increasing action calls them. Lite frontend also served from DeWEB |
| User value and commercial potential | User needs, target market, sustainable growth | Three personas, non-US stablecoin savers, fee model in Business model |
| Innovation | Originality in circuit design, features or UX | First market-hours-aware risk circuit for tokenized equities; plain-language guard rules shown next to circuit IDs |
| Ecosystem integration | TapeOut tools: DeWEB, FabX, TapeCode, TapeKit, TapeSend | Circuits, DeWEB edition opened through TapeKit; TapeSend alerts as a stretch goal |
| Product readiness and UX | Core features, full journey, low barrier | Full journey on mainnet with small amounts: onboard, plan, buy, borrow, guard fires, withdraw |
| Demo video | 3 min max: problem, features, users, business model, TapeOut usage | Script in Demo video script |
| Project description | Product, users and reach, revenue model, why users pay and stay | Lifted from this PRD |
| Existing work | Only work done during the event counts | New repo started Nov 21, 2026; commit history is the proof |
| Submission | Processor contract address and circuit IDs; access link | Listed in README and on the About screen |

## Solution overview

Breakwater has four pillars and one design principle: **circuits gate only actions that add risk; exits are never blocked.** A user can always withdraw or repay, even if the guard, keeper or frontend is down.

| Pillar | What the user sees | What runs underneath |
| --- | --- | --- |
| Autopilot | "$50 every Monday into NVDAx 60% / SPYx 40%" | PlanManager schedules ticks; keeper calls them; DEX swap with oracle-bounded minOut |
| Idle yield | "Your waiting cash earns yield" | USDC deposited into the Morpho Gauntlet USDC vault (ERC-4626), withdrawn just in time for each buy |
| Cash out | "Borrow $300 without selling" | Supply xStock to the Morpho market, borrow USDC, send to user |
| Guard | "Safe until Friday 18:00 UTC, then auto-trim to 25% LTV" | GuardRouter quantizes state into bits and calls TapeOut circuits; decisions emitted as events |

**Core loop**

1. User deposits USDC. It goes straight into the Morpho vault.
2. On each tick, the keeper calls `executeTick(account)`. The call is permissionless, so anyone can run it.
3. GuardRouter asks TradeGuard and SessionClock whether to proceed.
4. If allowed: withdraw the exact amount from the vault, swap to the basket, credit the account (or supply as collateral when Boost is on).
5. Separately, `checkRisk(account)` runs every few minutes. If LeverageGuard returns FORCE\_DELEVER, the contract repays from vault cash first, then sells a slice of collateral.

**Optional mode, stretch:** Yield-only. Principal stays in the vault, and only accrued yield buys stocks. It's slow, but it gives a clean "you can't lose your deposit to the market" story.

## Scope

MVP is the full journey on one borrow market and up to three xStocks. Everything else waits until after Dec 7.

**MVP (must ship by Dec 4 freeze)**

- Breakwater Account: EIP-7702 delegation for existing EOAs, with a scoped session key for the keeper
- DCA plans: 1 to 3 xStocks, weights, daily or weekly cadence
- Idle yield in the Morpho USDC vault
- Cash out: borrow USDC against one xStock market (the deepest one available, likely NVDAx or SPYx)
- Four guard circuits taped out on X Layer: TradeGuard, LeverageGuard, SessionClock, Breaker
- Auto-deleverage before market close on Fridays and the day before US holidays
- Keeper bot (permissionless calls) plus a public status page
- Next.js app and a DeWEB lite edition opened through TapeKit
- Mainnet deployment with small real amounts, plus a fork setup for the time-compressed demo

**Stretch (only if MVP is green by Dec 2)**

- Boost: auto-loop up to 1.3x exposure
- Yield-only mode
- Gas paid in USDC through a paymaster
- TapeSend on-chain alerts when the guard fires

**Out of scope**

- US persons, fiat on-ramp, tax reports
- Our own lending market or oracle
- Cross-chain deposits, mobile app
- Shorting, options or any asset other than xStocks and USDC

## User flows

The user signs twice: once to set up the account and once to fund it. After that, everything runs on its own until they choose to cash out or withdraw.

**A. Onboard (target under 60 seconds)**

1. Connect OKX Wallet or any EVM wallet on X Layer (chain 196).
2. Geofence check and terms acceptance.
3. Sign one EIP-7702 delegation plus a session-key permission. Scope: Breakwater contracts only, max USDC per tick, 90-day expiry.
4. Deposit USDC. USDT0 is swapped to USDC in the same batch.

**B. Create a plan**

1. Pick up to 3 xStocks and their weights.
2. Set the amount and cadence: daily, weekly or biweekly.
3. Pick a risk profile: Safe (no borrowing), Balanced (cash out allowed) or Boost (stretch).
4. Preview screen: next buy time, projected idle yield, and each guard rule in plain words with its circuit ID and processor address.
5. Confirm. No extra signature is needed because the session key covers it.

**C. Scheduled buy (automatic)**

1. Keeper calls `executeTick(account)` once the tick is due.
2. GuardRouter builds input bits and calls TradeGuard. If denied, it emits `Decision(account, circuit, reason)` and stops.
3. If allowed: withdraw amount plus fee from the vault, then swap on the DEX with minOut set to the oracle price minus max slippage.
4. Credit xStocks to the account. Activity feed shows "Bought 0.21 NVDAx, guard: allowed".

**D. Cash out**

1. User picks an amount. UI shows resulting LTV, liquidation price and "safe until" time.
2. LeverageGuard checks the post-action LTV against the cap for the current market state.
3. If allowed: supply xStock collateral to Morpho, borrow USDC, send to the user's wallet.

**E. Auto-deleverage (automatic)**

1. Keeper calls `checkRisk(account)` every 5 minutes, and every minute in the 2 hours before a close.
2. SessionClock reports CLOSING\_SOON. LeverageGuard sees LTV above the weekend cap and returns FORCE\_DELEVER.
3. The contract repays from vault USDC first, then sells the smallest collateral slice that reaches the target LTV.
4. The user gets a notice: "Trimmed to 25% LTV before the weekend. Reason: SessionClock #C3."

**F. Withdraw or repay (never gated)**

1. User withdraws any amount, or closes everything in one click: repay, withdraw collateral, sell if asked, send USDC.
2. These paths skip the guards by design, so the user's exit can't depend on our circuits or keeper.

## Functional requirements

P0 ships in the MVP, P1 is stretch, P2 comes after the hackathon. 19 of the 24 requirements are P0.

| ID | Requirement | Priority | Acceptance |
| --- | --- | --- | --- |
| ACC-1 | Delegate an existing EOA to the Breakwater Account via EIP-7702 | P0 | One signature; account usable on chain 196 |
| ACC-2 | Session key scoped to Breakwater contracts, per-tick USDC cap, expiry | P0 | Key can't call any other target; revocable in one tx |
| ACC-3 | Gas in USDC via paymaster | P1 | User holds no OKB |
| PLN-1 | Create, edit, pause or delete a plan: up to 3 xStocks, weights summing to 100% | P0 | Validated on-chain |
| PLN-2 | Cadence: daily, weekly, biweekly; next tick timestamp stored | P0 | Tick callable only after due time |
| PLN-3 | Fee taken per executed buy, sent to treasury | P0 | Fee shown in preview and event |
| EXE-1 | `executeTick` is permissionless and idempotent per tick | P0 | Second call in the same window reverts |
| EXE-2 | Swap with minOut from oracle price minus max slippage | P0 | Tick skipped, not reverted, if quote is worse |
| EXE-3 | Minimum buy size so fees and gas stay sane | P0 | Set per asset |
| YLD-1 | Idle USDC deposited into the Morpho USDC vault on deposit | P0 | Vault shares held by the account |
| YLD-2 | Just-in-time withdrawal of the exact amount per tick | P0 | No residual dust over 1 cent |
| YLD-3 | Yield-only mode | P1 | Principal never leaves the vault |
| BRW-1 | Cash out: supply collateral, borrow USDC from the Morpho xStocks market | P0 | Post-action LTV under the active cap |
| BRW-2 | Boost loop up to 1.3x exposure | P1 | Blocked in CLOSING\_SOON and CLOSED states |
| GRD-1 | Every risk-increasing action calls a TapeOut circuit before executing | P0 | Decision event with circuit ID and output bits |
| GRD-2 | `checkRisk` is permissionless; FORCE\_DELEVER output triggers repay | P0 | Anyone can call it; no admin needed |
| GRD-3 | Breaker latch pauses risk-increasing actions only | P0 | Withdraw and repay still work when tripped |
| GRD-4 | Exits never pass through guards | P0 | Withdraw works with the processor address set to a dead contract (fork test) |
| UI-1 | Plain-language guard rules with circuit ID and processor address | P0 | Visible before a plan is confirmed |
| UI-2 | Activity feed of decisions, buys, trims | P0 | Indexed from events |
| UI-3 | "Safe until" countdown and liquidation price | P0 | Matches contract math |
| WEB-1 | DeWEB lite edition opened through TapeKit | P0 | Self-contained page, no off-chain references |
| NTF-1 | TapeSend alert when the guard trims a position | P1 | Message lands within one block of the trim |
| GRD-5 | Guard circuits listed for other X Layer apps to call | P2 | Fee per call routed to circuit owner |

## TapeOut circuit spec

Four circuits hold the policy, and Solidity only feeds them facts. GuardRouter reads chain state (prices, LTV, time), quantizes it into small integers and calls the circuits. All thresholds are hardwired in the gates, so anyone can verify what the rules are by evaluating the circuit. Fusebox, an earlier entry, uses the same pattern: its wallet calls `eval` on a TapeOut processor for combinational fuses and `step` for latch-based ones ([Fusebox](https://github.com/0xdopewilly/fusebox)).

**Policy changes:** circuits are immutable. A new policy means a new circuit ID, and GuardRouter switches pointers behind a 24-hour timelock that users can see in the app.

### C1 TradeGuard (combinational, `eval`)

Approves a scheduled buy. 17 inputs, 3 outputs.

| Signal | Bits | Meaning |
| --- | --- | --- |
| amt | 6 | Tick amount in $10 buckets (0 to 63) |
| cap | 6 | Per-tick cap from the session key, same buckets |
| fresh | 1 | Oracle updated within its heartbeat plus grace |
| slip\_ok | 1 | DEX quote within max slippage of the oracle price |
| paused | 1 | Output of C4 Breaker |
| open | 1 | C2 state is SESSION or EXTENDED |
| hours\_only | 1 | User chose "buy only while markets are open" |
| **ALLOW** (out) | 1 | Proceed with the buy |
| **REASON** (out) | 2 | 00 ok, 01 over cap, 10 oracle or slippage, 11 paused or closed |

Logic: ALLOW = (amt ≤ cap) AND fresh AND slip\_ok AND NOT paused AND (open OR NOT hours\_only).

### C2 SessionClock (combinational, `eval`)

Turns the time into a market state. 13 inputs, 2 outputs.

| Signal | Bits | Meaning |
| --- | --- | --- |
| dow | 3 | Day of week, UTC (0 = Mon) |
| slot | 6 | 30-minute slot of the UTC day (0 to 47) |
| dst | 1 | US daylight time in effect |
| hol\_today | 1 | NYSE closed today (from the on-chain holiday calendar) |
| hol\_tomorrow | 1 | NYSE closed tomorrow |
| early\_close | 1 | Half day: session ends 13:00 ET |
| **STATE** (out) | 2 | 00 SESSION, 01 EXTENDED, 10 CLOSING\_SOON, 11 CLOSED |

Logic: SESSION = regular hours 9:30 to 16:00 ET (13:30 to 20:00 UTC under daylight time, 14:30 to 21:00 UTC otherwise). CLOSING\_SOON = the last 4 slots (2 hours) of a session that is followed by a weekend or holiday. CLOSED = Saturday, Sunday or hol\_today. Everything else on a weekday is EXTENDED, where 24/5 feeds still price the stock.

In-window test case: Friday Nov 27, 2026 is a half day before a weekend, so CLOSING\_SOON starts 2 hours before the early close.

### C3 LeverageGuard (combinational, `eval`)

Approves borrows and orders trims. 19 inputs, 4 outputs.

| Signal | Bits | Meaning |
| --- | --- | --- |
| cur\_ltv | 7 | Current LTV in 1% steps, saturating at 127 |
| post\_ltv | 7 | LTV after the requested action |
| profile | 2 | 00 Safe, 01 Balanced, 10 Boost |
| state | 2 | Output of C2 |
| fresh | 1 | Oracle fresh |
| **ALLOW\_BORROW** (out) | 1 | post\_ltv ≤ cap(profile, state) AND fresh |
| **FORCE\_DELEVER** (out) | 1 | See formula below |
| **TARGET** (out) | 2 | 00 none, 01 trim to 25%, 10 trim to 15%, 11 repay fully |

Hardwired caps, by profile and market state. Safe never borrows.

| Profile | SESSION or EXTENDED | CLOSING\_SOON or CLOSED |
| --- | --- | --- |
| Balanced | 35% | 25% |
| Boost | 23% (about 1.3x exposure) | 15% |

Trim rule, with a 3-point hysteresis h so the guard doesn't churn:

```latex
\text{FORCE} = \big(L_{cur} > C(p,s) + h\big) \;\lor\; \big(L_{cur} > 40\%\big) \;\lor\; \big(\lnot \text{fresh} \land L_{cur} > 25\%\big)
```

### C4 Breaker (sequential, `step`, 1 LATCH)

Emergency pause for risk-increasing actions only. 3 inputs, 1 output.

| Signal | Bits | Meaning |
| --- | --- | --- |
| trip\_dev | 1 | Oracle and DEX price differ by more than 5% |
| trip\_guardian | 1 | Guardian multisig pressed pause |
| reset | 1 | Owner reset, allowed only after a 1-hour cooldown |
| **PAUSED** (out) | 1 | Latched until reset |

**Gate budget:** keep each circuit at 150 NAND gates or fewer. For calibration, Fusebox's Daily Cap fuse uses 24 inputs and 108 NAND gates, and its Breaker uses 4 inputs, 10 NAND gates and 1 LATCH ([Fusebox](https://github.com/0xdopewilly/fusebox)). Comparisons against hardwired constants are cheaper than input-to-input comparators, which is why the caps live in the gates.

**To confirm on day 1:** exact `eval` and `step` signatures, how input bits are packed, and the circuit mint and tape-out flow. The public TAPs repo doesn't spell these out yet, so read them from the processor contract and the Fusebox toolchain.

## System architecture

Six contracts on X Layer, three off-chain pieces and four external protocols. GuardRouter is the only path to a risk-increasing action, and it always asks the TapeOut processor first.

&#91;embedded content: Breakwater architecture · on-chain contracts, external protocols, off-chain keepers\]

Withdraw and repay go from PlanManager straight to the adapters and never touch GuardRouter, so exits work even if the guard is down.

| Component | Responsibility | Key functions or notes |
| --- | --- | --- |
| BreakwaterAccount | EIP-7702 delegate; holds vault shares, xStocks and debt; validates session keys | `execute(batch)`, `setSessionKey`, `revokeSessionKey` |
| PlanManager | Plans, schedules, fees, the entry point for ticks and exits | `createPlan`, `executeTick`, `checkRisk`, `cashOut`, `withdraw`, `repay`, `closeAll` |
| GuardRouter | Reads oracle, LTV and clock; packs bits; calls circuits; emits `Decision` events | `tradeCheck`, `leverageCheck`, `breakerStep`, timelocked `setCircuit` |
| HolidayCalendar | NYSE holidays and early closes for 2026 and 2027 | Timelocked setter; feeds `hol_today`, `hol_tomorrow`, `early_close` |
| MorphoAdapter | Vault deposit and withdraw; supply, borrow, repay on the xStocks market | Isolated so a second lender can be added later |
| SwapAdapter | Swaps with oracle-bounded minOut | Router is configurable: Uniswap or OKX DEX |
| Keeper | Calls `executeTick` and `checkRisk` | Node and viem; two instances on separate infra |
| Indexer | Builds the activity feed from events | Scan logs in cached block windows; Fusebox notes that public X Layer RPCs cap `eth_getLogs` ranges |
| Frontend | Next.js app and the DeWEB lite edition | DeWEB build must have no off-chain references |

Gas on X Layer is paid in OKB ([BitGo](https://developers.bitgo.com/docs/okbxlayer.md)). The keeper's gas is covered by the per-buy fee.

## Risk model and parameters

The guard keeps every position far enough below the market's liquidation LTV (LLTV) to survive a large Monday-open gap. The largest price drop a position survives is:

```latex
d_{max} = 1 - \frac{L}{LLTV}
```

With an assumed LLTV of 62.5% (replace with the real Morpho market value on day 1):

| Position LTV | Survives a drop of up to | When it applies |
| --- | --- | --- |
| 15% | 76% | Boost, weekend cap |
| 23% | 63% | Boost, weekday cap |
| 25% | 60% | Balanced, weekend cap |
| 35% | 44% | Balanced, weekday cap |
| 40% | 36% | Hard cap, any profile |

| Parameter | Value | Why |
| --- | --- | --- |
| Max slippage per buy | 50 bps | Skip the tick and retry next window instead of overpaying in thin pools |
| Oracle staleness | Heartbeat plus 10 min grace | Stale price blocks risk-increasing actions and trims anything above 25% |
| Price deviation trip | Oracle vs DEX over 5% | Trips the Breaker latch |
| Hysteresis | 3 LTV points | Prevents trim, re-borrow, trim loops |
| Risk check cadence | Every 5 min, every 1 min in CLOSING\_SOON | Trims land before the close, not after |
| Trim order | Vault USDC first, then the smallest collateral slice | Sells as little stock as possible |
| Timelock on policy change | 24 hours | Users see a new circuit before it applies |

**Failure modes the design accepts:** if the keeper is down, anyone can call `checkRisk`, but no one may. Mitigation: two keepers on separate infra, plus a public bounty of a small fee for any caller who triggers a needed trim. If DEX liquidity is too thin to trim, the contract trims partially and retries each minute.

## Business model

Three small fees on actions users already want, plus a later business selling the guard to other apps. A typical user is worth about $29.50 a year, so 10,000 users is about $295K in annual revenue.

| Revenue line | Rate | Example user | Per user per year |
| --- | --- | --- | --- |
| DCA execution fee | 0.25% of each buy | $200 a week, $10,400 a year | $26.00 |
| Yield performance fee | 10% of vault yield | $300 average idle balance at an assumed 5% | $1.50 |
| Borrow origination | 0.20% one-time | One $1,000 cash out | $2.00 |
| **Total** |  |  | **$29.50** |

**Why users pay and stay:** the plan runs without them, and leaving means rebuilding the plan, the yield parking and the guard by hand. For the pitch, compare the 0.25% fee with the FX spread and fees a user in India or SEA pays to buy US stocks through a broker today (pull one real broker's numbers before recording).

**Later (P2): guard as a service.** Other X Layer apps that lend against xStocks can call SessionClock and LeverageGuard for a per-call fee routed to the circuit owner, the same model Fusebox uses for its fuses.

**Growth:** launch inside OKX Wallet's DeFi surfaces and ride the Morpho xStocks collateral incentives while they run.

## Success metrics

For the hackathon, success is a working mainnet journey with real guard decisions on-chain. After it, success is zero liquidations among guarded users.

| Metric | Hackathon target (by Dec 6) | 90 days after launch |
| --- | --- | --- |
| Circuits taped out on X Layer | 4 | 4 plus at least 1 external app calling them |
| On-chain guard decisions | 50 or more, including at least 1 real pre-weekend trim | Every risk action guarded |
| Mainnet test wallets with a live plan | 20 | 2,000 active plans |
| Scheduled ticks executed on time | 95% or more | 99% or more |
| Guarded positions liquidated | 0 | 0 |
| Assets under management | Not a target | $1M |
| 4-week plan retention | Not measurable | 60% |

## Demo video script

The video is built around one moment: the guard trims a position on Friday, and that position survives a Monday gap that liquidates an unguarded twin. Total runtime 3:00. Time-compressed scenes run on an X Layer mainnet fork; the proof scene shows real mainnet transactions.

| Time | On screen | Voiceover |
| --- | --- | --- |
| 0:00 to 0:20 | Stablecoin balance, US stock tickers, a liquidation headline | "Millions save in dollars on-chain and want US stocks. Borrowing against them has a weekend problem." |
| 0:20 to 0:50 | Onboard in 2 signatures, create "$50 weekly, NVDAx 60 / SPYx 40" | "Two signatures. Your waiting cash earns yield in Morpho." |
| 0:50 to 1:15 | Fork time-warp: 4 weekly buys land, activity feed shows "guard: allowed" | "Every buy is approved by a circuit on X Layer." |
| 1:15 to 1:40 | Cash out $300 at 35% LTV, the Balanced cap; the twin borrows the same; "safe until Fri 18:00 UTC" | "Need cash? Borrow without selling." |
| 1:40 to 2:20 | Split screen: Breakwater vs an unguarded twin. Friday: SessionClock reads CLOSING\_SOON, LeverageGuard trims to 25%. Monday open: simulated 45% gap. Twin is liquidated, Breakwater survives | "The rules aren't a promise. They're gates on-chain." |
| 2:20 to 2:45 | Explorer: processor address, circuit IDs, a real mainnet `eval` decision; DeWEB edition opened through TapeKit | "Anyone can check the rules. The app itself is served from chain." |
| 2:45 to 3:00 | Fee table and target users | "0.25% per buy. Built for the next million stock buyers on X Layer." |

The 45% gap is chosen on purpose: it sits between the 44% a 35% LTV position survives and the 60% a 25% position survives, using the assumed 62.5% LLTV. Re-pick it once the real LLTV is known.

## Build plan

Circuits and contracts are the critical path: if C1 to C4 aren't taped out by Nov 28, cut Boost and yield-only for good and protect the core journey. Mainnet deploy on Dec 2 leaves Friday Dec 4 for a real pre-weekend trim on mainnet before the freeze.

&#91;embedded content: Build plan · Nov 21 to Dec 7, 2026\]

The Nov 27 half day falls inside the build window, so it's the first live test of SessionClock's CLOSING\_SOON state, on a fork if mainnet isn't ready. Owners per workstream are still open.

## Risks and open questions

The biggest risk is integration unknowns, not product risk, so day 1 and 2 are a verification spike. If a check fails, the fallback column says what changes.

| Risk | Impact | Mitigation or fallback |
| --- | --- | --- |
| TapeOut `eval` and `step` interface differs from what we assume | Circuit design slips | Read the processor contract and the Fusebox toolchain on day 1; keep inputs at 19 bits or fewer |
| Thin DEX liquidity for xStocks on X Layer | Buys skip, trims fail | Use OKX DEX aggregator routing; restrict MVP to the 2 or 3 deepest xStocks |
| Morpho xStocks market missing for a chosen stock | Cash out limited | Launch cash out on whichever market exists; Aave as a backup only if it lists xStocks collateral |
| No 24/7 Chainlink feed on X Layer for our stocks | Weekend prices frozen | Treat CLOSED as stale-adjacent: no new borrows, trim to 15% before close |
| EIP-7702 support on X Layer or OKX Wallet incomplete | Onboarding breaks | Fall back to an ERC-4337 smart account via an AA provider that supports X Layer |
| Regulation and geofencing | Can't serve some users | Block US persons; state it in terms and the submission |
| Unaudited contracts | Loss of funds | Small mainnet caps per account during the hackathon; say so in the UI |
| Scope creep | Miss the deadline | Boost and yield-only stay stretch; freeze Dec 4 |

**Verify on day 1 and 2**

- [ ] TapeOut processor on X Layer: `eval` and `step` signatures, input packing, cost of minting and taping out a circuit
- [ ] DeWEB publish cost and flow (Fusebox reports a one-time 0.08 OKB container fee)
- [ ] Morpho on X Layer: vault address, xStocks market IDs, their LLTVs and oracles
- [ ] Chainlink feeds on X Layer for the chosen xStocks: 24/5 or 24/7, heartbeat values
- [ ] DEX depth: quote $50, $500 and $5,000 buys for each candidate xStock
- [ ] EIP-7702 delegation works on chain 196 with OKX Wallet
- [ ] xStocks eligibility rules and which countries to block
- [ ] Team owners for each workstream in the build plan

## Sources

- [Build X Series: X Layer TapeOut Accelerate](https://web3.okx.com/xlayer/build-x-series): rules, judging, deadline
- [Fusebox repo](https://github.com/0xdopewilly/fusebox): TapeOut `eval` and `step` usage, circuit sizes, DeWEB publish flow
- [Hashfront repo](https://github.com/syther069/hashfront): policy circuit plus DeWEB pattern
- [awesome-tapeout](https://github.com/trytotapeout/awesome-tapeout): TapeKit, TAPs, ecosystem projects
- [Crypto Briefing: X Layer tokenized stock growth](https://cryptobriefing.com/x-layer-tokenized-stocks-32m-market-cap/)
- [HokaNews: Morpho launches on X Layer](https://www.hokanews.com/2026/11/morpho-launches-on-okxs-x-layer-with.html)
- [The Block: Aave goes live on X Layer](https://www.theblock.co/news/business/2026-03-30-aave-goes-live-okx-x-layer-395594)
- [CoinStats: Chainlink 24/7 pricing for tokenized stocks](https://coinstats.app/news/eacc284fcf9e9861099ac3193f3d730b7250ce63ee200a66b52186482056ec3b_Chainlink-Launches-247-Pricing-for-Tokenized-Stocks-as-Aave-Addresses-Weekend-Risk/)
- [BitGo: OKB X Layer](https://developers.bitgo.com/docs/okbxlayer.md): OKB gas token, network details
