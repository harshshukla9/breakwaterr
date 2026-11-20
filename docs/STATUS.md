# Status

Last updated: Nov 21, 2026 (day 1, keeper added).

## Done

| Area | State |
| --- | --- |
| Circuits C1 to C4 | Built, tested exhaustively against spec functions (C1 2^17, C2 2^13, C3 2^19 inputs, C4 all state/input pairs), all within the 150-gate budget. TAP-02 simulator checked against the published conformance vectors. |
| Real processor | Fork test tapes out C1 to C4 on the X Layer processor `0x57F3…A355` and fuzzes its outputs against the reference rules. All pass. |
| GuardRouter | Clock inputs from `block.timestamp` (UTC day, slot, US DST) plus `HolidayCalendar`. C2 → C1 / C3 decisions, C4 latch, `Decision` events, fail-closed on processor errors, 24-hour timelocked circuit switch with pinned netlist hashes, guardian pause, owner reset after a 1-hour cooldown. |
| PlanManager | configure / revoke, deposit to vault, plans (1 to 3 assets, weights, daily/weekly/biweekly), permissionless idempotent `executeTick`, exact just-in-time vault withdrawal, 0.25% fee, oracle-bounded minOut, skip-not-revert on denial, `cashOut` with 0.20% origination fee, permissionless `checkRisk` (vault cash first, then a collateral sale through the Morpho repay callback), `withdraw` / `repay` / `closeAll` with no guard on the path. |
| BreakwaterAccount | EIP-7702 delegate that runs one atomic onboarding batch, callable only by the EOA itself. Tested with `signAndAttachDelegation`. |
| Keeper | `keeper/`: account discovery from PlanManager events (windowed `eth_getLogs` that halves the range when an RPC refuses it), `executeTick` for due plans, `checkRisk` sweeps that send only when the simulation says a trim is due, 5-minute cadence that drops to 1 minute in CLOSING_SOON or when the next sweep would land in it, lost races (`NotDue` etc.) counted rather than treated as errors, 20% gas headroom. Status page at `/`, JSON at `/status.json`, `/healthz` for uptime checks. |
| Local stack | `script/DeployLocal.s.sol`: mock processor running the real C1 to C4 netlists, mock USDC, xStocks, vault, Morpho and DEX, two onboarded accounts (alice with a $50 weekly plan, and the twin). Writes `deployments/local.json` for the keeper and, next, the app. |
| Tests | 44 unit tests, 5 fork tests, and a keeper end-to-end test on anvil (discover, buy, no double tick, cash out to 35%, fast cadence before CLOSING_SOON, trim to 25% before Thanksgiving). The demo story is a test (`test_demo_weekendGap`): guarded and unguarded twins at 35%, a Friday trim, then a 45% Monday gap liquidates the twin and not the Breakwater account. GRD-4 is a test: exits succeed with the processor replaced by reverting code. |

## Day-1 verification

- [x] TapeOut `eval` / `step` signatures, input packing (LSB first), netlist format (TAP-02), mint and tape-out
      flow (ERC-1155 NAND/LATCH transistors, `tapeout(nl, nIn, nOut)`). Cost: about 0.036 OKB for all four.
- [ ] Morpho on X Layer: vault address, xStocks market IDs, LLTVs and oracles (the tests assume LLTV 62.5%)
- [ ] Chainlink feeds on X Layer for the chosen xStocks: 24/5 or 24/7, heartbeat values
- [ ] DEX depth and router choice (Uniswap v3 vs the OKX DEX aggregator); then write the real `SwapAdapter`
- [ ] EIP-7702 delegation on chain 196 with OKX Wallet
- [ ] DeWEB publish cost and flow
- [ ] xStocks eligibility rules and the countries to block
- [ ] Check the 2026 and 2027 NYSE holidays and early closes in `HolidayCalendar` against the NYSE's published calendar

## Decisions and departures from the PRD

1. **No session key.** The keeper's calls are permissionless, so the account needs no key to delegate.
   Each account sets its own limits in `PlanManager.configure` (per-tick cap, expiry of 90 days at most, and
   risk profile), and `revoke()` ends them in one transaction. `BreakwaterAccount` holds no policy: it only
   batches onboarding. The account keeps custody of everything, and the manager acts through standard
   allowances (vault shares, collateral token) and a Morpho authorization, which the user can revoke directly.
2. **CLOSING_SOON runs from 2 hours before the close until UTC midnight** when the close is followed by a
   weekend or holiday. The PRD's literal rule would make Friday evening EXTENDED, which re-opens the 35%
   weekday cap after the close. Saturday onward is CLOSED, as specified.
3. **Out-of-range clock inputs** (dow 7, slot of 48 or more) read as CLOSED, so the circuit fails closed.
4. **C1 REASON priority:** paused or closed beats oracle or slippage, which beats over cap.
5. **C3 TARGET:** Balanced trims to 25%, Boost to 15%, and Safe (or the reserved profile value) repays fully.
   Trims aim 1 point under the target so rounding and slippage still land at or below it.
6. **Quantisation:** the amount rounds up and the cap rounds down into $10 buckets. The cap saturates at 62,
   so a saturated amount can never pass. The largest tick is $620.
7. **The Breaker is global**, not per account. A price deviation is a market-wide signal.
8. **A dead processor** blocks buys and borrows and orders no trims. Exits are unaffected.
9. **Starved gas reverts; it does not fail closed.** Found while building the keeper: every guard call sat in a
   try/catch, so `eth_estimateGas` settled on a limit where LeverageGuard's `eval` ran out of gas, the catch
   branch ran, and a due trim silently did not happen (reproduced at 320k gas). The same applied to ticks, which
   anyone could push back 30 minutes for someone else by calling with tight gas. `GasGuard.check` now
   reverts when a catch is reached with 1/63 or less of the pre-call gas left. It covers every try/catch in
   GuardRouter and PlanManager. A genuinely dead processor still fails closed, and `test/GasGrief.t.sol` sweeps
   gas limits to prove it.

## Next

1. Keeper hosting: two instances with separate keys and a staggered start (`START_DELAY_MS`), a funded OKB
   balance, and an uptime check on `/healthz`. This waits for the mainnet deploy.
2. Indexer for the activity feed (`Decision`, `Bought`, `TickSkipped`, `Trimmed`), using windowed `eth_getLogs`.
3. Next.js app: onboarding (7702 batch), plan builder with plain-language guard rules plus circuit IDs,
   cash-out preview (LTV, liquidation price, "safe until"), activity feed, About page.
4. DeWEB lite edition opened through TapeKit.
5. The real `SwapAdapter` once the DEX is chosen. Mainnet tape-out and deploy with small caps.
6. Stretch: Boost loop, yield-only mode, 10% vault performance fee, USDC paymaster, TapeSend alerts.
