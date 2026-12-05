# Breakwater

A one-click autopilot for tokenized US stocks (xStocks) on X Layer. Each buy, borrow and deleverage is
approved by TapeOut guard circuits whose rules are hardwired in gates, so no backend can change them...

- **Autopilot:** set a USDC amount, a basket of up to 3 xStocks and a cadence once. Keepers run the buys,
  and anyone can call them.
- **Idle yield:** cash waiting for the next buy sits in the Morpho USDC vault.
- **Cash out without selling:** borrow USDC against your xStocks, capped by LeverageGuard.
- **Boost:** borrow to buy more of your xStock in one transaction, up to 1.3x exposure, only while the market is open.
- **Breakwater guard:** on-chain circuits enforce LTV caps, oracle freshness and a market-hours rule that
  deleverages before weekends and holidays.
- **Exits are never gated:** withdraw, repay and close-all skip the guard. They work with the processor dead.

Product spec: [docs/PRD.md](docs/PRD.md). Build status and decisions: [docs/STATUS.md](docs/STATUS.md).
**Base Sepolia public demo:** [docs/BASE_SEPOLIA.md](docs/BASE_SEPOLIA.md).
Built for X Layer TapeOut Accelerate (Build X series); also ships a Base Sepolia mock-stack demo so users can try the full flow with MetaMask. The repo was started on Nov 21, 2026.

## Repo layout

| Path | What |
| --- | --- |
| `circuits/` | Gate-level toolchain (TypeScript, no runtime deps): NAND/LATCH builder, TAP-02 encoder and simulator, circuits C1 to C4, exhaustive tests. `npm run build` writes `build/circuits.json`. |
| `contracts/` | Foundry project: `GuardRouter`, `PlanManager`, `HolidayCalendar`, `BreakwaterAccount` (EIP-7702 delegate), libraries, mocks, unit tests, an X Layer fork test, tape-out and deploy scripts. `DeployLocal.s.sol` for anvil; `DeployBaseSepolia.s.sol` + `TestnetFaucet` for the public Base Sepolia demo. |
| `keeper/` | Node and viem keeper: runs due `executeTick` calls, sweeps `checkRisk` every 5 minutes (every minute in and just before CLOSING_SOON), and serves a status page. Both calls are permissionless, so the keeper is a convenience, not a trust assumption. Also holds the activity-feed indexer, optional TapeSend trim alerts, and the video demo script (`scripts/demo.ts`). |
| `sdk/` | Dependency-free TypeScript shared by the keeper, app and DeWEB page: ABIs, decision decoding with plain-language guard rules, a SessionClock mirror for "safe until" times, and position math (LTV, liquidation price, cash-out and Boost previews). |
| `app/` | Next.js static app: dashboard, plan builder, cash out and Boost, exits, About. Onboarding is one EIP-7702 transaction, an EIP-5792 batch, or sequential calls, depending on the wallet. |
| `deweb/` | DeWEB lite edition: one self-contained HTML file that talks only to the chain, with a build-time scan that refuses any outside request. `publish.mjs` prints the plan and sends only with `--yes`. |
| `docs/` | PRD, status, Base Sepolia go-live guide. |

## Guard circuits

| ID | Circuit | Kind | Pins (in/out) | Gates | Rule |
| --- | --- | --- | --- | --- | --- |
| C1 | TradeGuard | `eval` | 17 / 3 | 51 NAND | ALLOW = amt ≤ cap ∧ fresh ∧ slip_ok ∧ ¬paused ∧ (open ∨ ¬hours_only) |
| C2 | SessionClock | `eval` | 13 / 2 | 98 NAND | SESSION / EXTENDED / CLOSING_SOON / CLOSED from UTC day, slot, DST and NYSE calendar |
| C3 | LeverageGuard | `eval` | 19 / 4 | 135 NAND | Borrow cap 35% / 25% (Balanced), 23% / 15% (Boost), 40% hard cap, 3-point hysteresis |
| C4 | Breaker | `step` | 3 / 1 | 7 NAND + 1 LATCH | Latched pause on >5% oracle/DEX deviation or guardian; 1-hour reset cooldown |

The bit layout is shared by `circuits/src/circuits.ts` and `contracts/src/libraries/Pins.sol`.

Verified on an X Layer mainnet fork (processor `0x57F3…A355`): all four circuits tape out, and the real
processor's answers match the reference rules. Measured `eval` gas: LeverageGuard about 344k, SessionClock
about 246k. Tape-out cost at the current prices is about 0.036 OKB plus gas: 292 transistors at 0.0001 OKB,
a 0.00066 OKB mint fee per transistor type, and a 0.0013 OKB tape-out fee per circuit.

## Run it

Requirements: Node 23.6 or later, and [Foundry](https://book.getfoundry.sh/).

### One command (local stack)

Starts anvil, deploys mocks, keeper (+ activity feed), and the Next.js app:

```sh
git clone --recurse-submodules <repo>
cd breakwaterr
npm run setup    # first time: submodules, npm install, circuit build
npm run dev      # anvil → DeployLocal → keeper → app
```

| Service | URL |
| --- | --- |
| App | http://localhost:3000 |
| Keeper status | http://localhost:8080 |
| Activity feed | http://localhost:8090/activity |
| Anvil RPC | http://127.0.0.1:8545 |

Ctrl+C stops everything. If ports are stuck: `npm run stop`.

Flags: `npm run dev -- --no-app` skips the UI, and `--static` serves the production build instead of `next dev`.
Logs land in `.dev/`.

If a port is busy, run a second stack with `npm run dev -- --port-offset=1` (app on 3001, keeper on 8081, activity on
8091, anvil on 8546). Stop it with `npm run stop -- --port-offset=1`. On Windows, the scripts only stop processes they
started. On macOS and Linux, they also stop whatever else is using those ports.

### Base Sepolia (public testnet)

Users connect MetaMask on chain **84532**, claim faucet tokens, and run the full product against mocks (real C1–C4 netlists on `MockProcessor`). Step-by-step: [docs/BASE_SEPOLIA.md](docs/BASE_SEPOLIA.md).

```sh
export BASE_SEPOLIA_RPC=https://sepolia.base.org
export PRIVATE_KEY=0x...          # deployer with Base Sepolia ETH
npm run deploy:base-sepolia       # writes deployments/base-sepolia.json

# keeper (fund a separate key; see keeper/.env.base-sepolia.example)
cd keeper && cp .env.base-sepolia.example .env   # set KEEPER_KEY
npm install && npm start
# or: fly deploy from repo root (keeper/fly.toml)

INDEXER_URL=https://<keeper-host> KEEPER_URL=https://<keeper-host> npm run enrich:base-sepolia
npm run build:app:base            # static app/out for any host
```

### X Layer (mainnet)

**Read [docs/XLAYER.md](docs/XLAYER.md) before deploying. It covers a blocker with the Morpho vault.** This check is
read-only and needs no key:

```sh
npm run check:xlayer
```

### Manual / checks

```sh
npm run check                                 # circuits + forge test + keeper e2e
cd circuits && npm install && npm run check    # typecheck, exhaustive tests, build
cd ../contracts && forge test                 # unit tests on a TAP-02 mock processor
XLAYER_RPC=https://rpc.xlayer.tech forge test --match-path "test/fork/*"   # real processor, on a fork
```

Piecewise local stack (same thing `npm run dev` does):

```sh
anvil --timestamp 1795532400        # Tue Nov 24 2026, 15:00 UTC, in session
cd contracts && forge script script/DeployLocal.s.sol --rpc-url http://127.0.0.1:8545 --broadcast   # writes deployments/local.json
cd ../keeper && npm install
DEPLOYMENT=../deployments/local.json KEEPER_KEY=<anvil dev key 3> INDEXER_PORT=8090 npm start
cd ../app && npm install && npm run dev        # http://localhost:3000
cd ../deweb && npm install && npm run build    # dist/index.html, one file
cd ../keeper && node scripts/demo.ts           # video demo on anvil
```

Tape out and deploy (mainnet, small caps only: the contracts are unaudited):

```sh
forge script script/TapeOut.s.sol --rpc-url xlayer --broadcast --account <keystore>
# then set PROCESSOR, C1..C4, OWNER, GUARDIAN, TREASURY, VAULT, MORPHO, SWAP_ADAPTER, MARKET_* and:
forge script script/Deploy.s.sol --rpc-url xlayer --broadcast --account <keystore>
# SWAP_ADAPTER unset deploys UniswapV3Adapter (Uniswap v3 on X Layer); set its routes with setRoute
```

## Submission details

| Item | Value |
| --- | --- |
| Processor | to be filled after mainnet tape-out |
| Circuit IDs C1 to C4 | to be filled after mainnet tape-out |
| GuardRouter / PlanManager | to be filled after deploy |
| App / DeWEB edition | to be filled after deploy |

Not offered to US persons. The contracts are unaudited, so use small amounts.

## License

MIT. The TAP-02 conformance vectors in `circuits/test/vectors/` come from the Fusebox repository (MIT).
