# Status

Last updated: Dec 4, 2026.

> **Mainnet blocker:** the X Layer vault is a Morpho Vault V2, where `maxWithdraw` always returns 0. `PlanManager` reads
> that as no cash, so it would skip every buy. This needs a contract change. The planned NVDAx / SPYx basket does not
> work on Uniswap v3 either; wQQQx is the one xStock that passes every check (Dec 4). See [XLAYER.md](XLAYER.md),
> and run `npm run check:xlayer`.

## Done

| Area | State |
| --- | --- |
| Base Sepolia public demo | `DeployBaseSepolia.s.sol` + `TestnetFaucet` (capped USDC/NVDAx/SPYx, 24h cooldown). App chain meta for 84532 (ETH, Basescan, HTTPS RPC), faucet CTA, Alice/Twin hidden off anvil. Keeper ETH/Base Sepolia naming, shared-port indexer for Fly, `.env.base-sepolia.example`, Dockerfile + `fly.toml`. Guide: [BASE_SEPOLIA.md](BASE_SEPOLIA.md). **Broadcast to real Base Sepolia still needs a funded deployer + keeper host.** |
| X Layer checks | `npm run check:xlayer` (read-only) checks the vault, Morpho market, price feeds, Uniswap prices and, once deployed, the contracts. Templates: `deployments/xlayer.example.json`, `keeper/.env.xlayer.example`, `keeper/fly.xlayer.toml`. Results: [XLAYER.md](XLAYER.md). |
| Country blocking | `app/vercel.json` follows the issuer's list. It only works on Vercel and has not been tested on a live site. It does not cover DeWEB or direct contract calls. The country list needs legal advice. |
| USDT0 and deposit limit | Onboarding can convert USDT0 to USDC (tested on an X Layer fork, not with a real wallet). `maxDepositUsd` limits the first deposit in the app only; the contracts do not enforce it. |
| Local tools on Windows | `npm run dev`, `stop`, `setup`, `check` and `build:app:*` have Windows support. `--port-offset=N` runs a second stack, and `--static` serves the production build. |
| Submission | Draft description and video script: [SUBMISSION.md](SUBMISSION.md). |
| Circuits C1 to C4 | Built, tested exhaustively against spec functions (C1 2^17, C2 2^13, C3 2^19 inputs, C4 all state/input pairs), all within the 150-gate budget. TAP-02 simulator checked against the published conformance vectors. |
| Real processor | Fork test tapes out C1 to C4 on the X Layer processor `0x57F3…A355` and fuzzes its outputs against the reference rules. All pass. |
| GuardRouter | Clock inputs from `block.timestamp` (UTC day, slot, US DST) plus `HolidayCalendar`. C2 → C1 / C3 decisions, C4 latch, `Decision` events, fail-closed on processor errors, 24-hour timelocked circuit switch with pinned netlist hashes, guardian pause, owner reset after a 1-hour cooldown. |
| PlanManager | configure / revoke, deposit to vault, plans (1 to 3 assets, weights, daily/weekly/biweekly), permissionless idempotent `executeTick`, exact just-in-time vault withdrawal, 0.25% fee, oracle-bounded minOut, skip-not-revert on denial, `cashOut` with 0.20% origination fee, permissionless `checkRisk` (vault cash first, then a collateral sale through the Morpho repay callback), `withdraw` / `repay` / `closeAll` with no guard on the path. |
| BreakwaterAccount | EIP-7702 delegate that runs one atomic onboarding batch, callable only by the EOA itself. Tested with `signAndAttachDelegation`. |
| Keeper | `keeper/`: account discovery from PlanManager events (windowed `eth_getLogs` that halves the range when an RPC refuses it), `executeTick` for due plans, `checkRisk` sweeps that send only when the simulation says a trim is due, 5-minute cadence that drops to 1 minute in CLOSING_SOON or when the next sweep would land in it, lost races (`NotDue` etc.) counted rather than treated as errors, 20% gas headroom. Status page at `/`, JSON at `/status.json`, `/healthz` for uptime checks. |
| Boost (BRW-2) | `PlanManager.boost`: Boost profile only, TradeGuard with `hours_only` (refused from CLOSING_SOON until the next session), LeverageGuard on the worst-case post-trade LTV against 23%, then borrow, swap and supply as collateral in one call. 0.20% fee. |
| Swap adapter | `UniswapV3Adapter`: path-based, owner-set routes validated on `setRoute`. Uniswap v3 factory, QuoterV2, SwapRouter02 and WOKB on X Layer checked by a fork test. |
| Indexer | `keeper/src/indexer.ts`: windowed `eth_getLogs` over PlanManager and GuardRouter events, turned into plain-language lines (buys, skips with reason, cash outs, boosts, trims, guard decisions). Serves `/activity` and `/stats`, keeps a JSON snapshot so restarts resume. |
| TapeSend alerts (NTF-1) | Optional: after a trim the keeper sends a TapeSend message to the account (`TAPESEND_HUB`). Simulated first; failures are logged and never stop the keeper. |
| sdk | `sdk/`: shared ABIs, decision decoding, SessionClock mirror (checked against the chain over a full week of slots in the e2e test), position math checked against the contract tests. |
| App | `app/`: Next.js static export. Dashboard (positions, LTV, liquidation price, "safe until", guard state, activity), plan builder with each guard rule in plain language next to its circuit ID, cash out and Boost with previews, exits page (withdraw, repay, close all), About. Onboarding as one EIP-7702 transaction, an EIP-5792 batch, or sequential calls. Walked through end to end in a browser on the local stack. |
| DeWEB lite | `deweb/`: one HTML file (about 360 KiB) with the same core flows, chain RPC only. The build fails if the bundle references any other origin. `publish.mjs` targets the DeWEB contracts (Opener `0x536a…0106`, SiteRegistry, DomainBinding), prints the plan and sends only with `--yes`. |
| Demo | `keeper/scripts/demo.ts`: the PRD video scenes, time-compressed on anvil. The unguarded twin ends liquidatable; the Breakwater account ends healthy. |
| CI | `.github/workflows/ci.yml`: circuits (with a check that the netlists match the committed build), contracts, fork tests (allowed to fail on an RPC outage), keeper with the anvil e2e, app and DeWEB builds. |
| Local stack | `script/DeployLocal.s.sol`: mock processor running the real C1 to C4 netlists, mock USDC, xStocks, vault, Morpho, DEX and TapeSend hub. Alice is onboarded with a $50 weekly plan; the twin is a plain Morpho user. Writes `deployments/local.json` for the keeper, app and DeWEB build. |
| Tests | 59 contract tests (one pins `HolidayCalendar` to the NYSE dates), fork suites for the processor and Uniswap, and a keeper end-to-end test on anvil (discover, buy, no double tick, cash out to 35%, fast cadence before CLOSING_SOON, trim to 25% before Thanksgiving with one TapeSend alert, indexer feed, sdk clock vs chain). The demo story is a test (`test_demo_weekendGap`): guarded and unguarded twins at 35%, a Friday trim, then a 45% Monday gap liquidates the twin and not the Breakwater account. GRD-4 is a test: exits succeed with the processor replaced by reverting code. |

## Verification checklist

- [x] TapeOut `eval` / `step` signatures, input packing (LSB first), netlist format (TAP-02), mint and tape-out
      flow (ERC-1155 NAND/LATCH transistors, `tapeout(nl, nIn, nOut)`). Cost: about 0.036 OKB for all four.
- [x] Morpho on X Layer: addresses, market IDs, LLTVs (62.5%, 77% and 86%) and oracles, rechecked Dec 4. All seven
      USDC / USDT0 vaults on X Layer are Vault V2, so **no vault works with PlanManager** yet
- [x] Chainlink feeds on X Layer: all ten wrapped xStock feeds are 24/5, 24-hour heartbeat, 8 decimals (Dec 4). Use the
      wrapped tokens (wTSLAx, not TSLAx)
- [x] Router: Uniswap v3 on X Layer. Depth checked Dec 4: wQQQx and wTSLAx work, wGOOGLx is too thin, wNVDAx and
      wSPYx have no route
- [ ] EIP-7702 delegation on chain 196 with OKX Wallet. The chain side is confirmed (Dec 4): both public RPCs accept
      type-4 transactions and delegated EOAs exist on chain. Still needs one manual run in OKX Wallet, see
      [XLAYER.md](XLAYER.md#eip-7702-and-okx-wallet)
- [x] DeWEB publish flow and fee (0.08 OKB through the Opener, read from the verified contract). Not yet sent
- [x] TapeSend `send` selector confirmed in the hub implementation. Not yet sent on mainnet
- [ ] xStocks eligibility: the issuer's country list is applied on Vercel. Still needs legal advice, including on its
      "qualified or professional investors" rule
- [x] The 2026 and 2027 holidays and early closes in `HolidayCalendar` match the NYSE's published calendar (rechecked Dec 4,
      pinned by `test/HolidayCalendar.t.sol`)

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

10. **Boost is checked on the worst-case LTV.** The guard sees the LTV as if the bought collateral were worth
    its minimum output, so slippage cannot push a boost past 23%.
11. **Yield-only mode is not built.** PlanManager has under 2 KB of bytecode headroom left (22.6 KB of 24 KB),
    and yield-only needs its own accounting. It would go in a separate contract.
12. **The PRD's two notes on the DeWEB and TapeSend interfaces were secondhand.** Each signature was checked
    against the deployed contracts on X Layer before writing code against it.

## Next (needs funds, keys or a decision)

0. **Fix the vault problem and choose the stocks** (contract work, see [XLAYER.md](XLAYER.md)). wQQQx is the best fit today. Steps 2, 4 and 5 depend on it.
1. **Base Sepolia broadcast:** fund deployer + keeper, `npm run deploy:base-sepolia`, host keeper (Fly/Railway), `npm run build:app:base`, smoke-test MetaMask flow, commit `deployments/base-sepolia.json`.
2. Mainnet X Layer: tape out C1 to C4, deploy with small caps, fill in the README submission table. Needs the
   deployer key and OKB.
3. Done: real X Layer addresses, LLTVs and feeds are in `deployments/xlayer.example.json` and [XLAYER.md](XLAYER.md).
4. X Layer keeper hosting: two instances with separate keys, staggered start, funded OKB, uptime check on `/healthz`.
5. Publish the DeWEB edition (`node publish.mjs --yes`, about 0.08 OKB) and host the X Layer app.
6. Get legal advice on xStocks eligibility, test country blocking on the live site, and run onboarding once in OKX Wallet on chain 196.
7. Contract decisions: a real cap per account, and the PRD's reward for outside callers who trigger a trim. Neither is built.
8. Stretch, not started: yield-only mode (separate contract), 10% vault performance fee, USDC paymaster.
