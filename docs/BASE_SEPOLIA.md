# Base Sepolia public demo

Breakwater on Base Sepolia (84532) ships as a **mock-stack MVP**: real C1–C4 netlists on a `MockProcessor`, mock USDC / NVDAx / SPYx, mock Morpho + vault + DEX, and a capped `TestnetFaucet`. This is not real yield or stocks.

[Live demo](https://breakwater-delta.vercel.app): connect a wallet on Base Sepolia, claim mock tokens, deposit, and save a plan. You'll need Base Sepolia ETH for gas. Saved plans only buy automatically when a keeper is active, and the Activity feed requires a separate, long-running indexer.

The Base Sepolia-only NVDAx and SPYx mock feeds return their last configured prices with the current block timestamp. The seeded prices ($200 and $600) do not expire or require a keeper to refresh them. These are demo prices, not live market data.

- [PlanManager](https://sepolia.basescan.org/address/0x3c4E5a5c8870126eD4F9AD43aae8e4353910D420)
- [GuardRouter](https://sepolia.basescan.org/address/0x4C56EA223b95bd86e44ad52B49aCa59d09629A46)
- [TestnetFaucet](https://sepolia.basescan.org/address/0xC7E834662553Eda96c58312188fD0C4d7d055542)
- [All deployment addresses](../deployments/base-sepolia.json)

X Layer TapeOut / DeWEB / TapeSend stay on their own track.

## Prerequisites

1. Node ≥ 23.6, Foundry, `npm run setup`
2. Deployer wallet with Base Sepolia ETH ([faucet](https://www.coinbase.com/faucets/base-ethereum-sepolia-faucet))
3. Separate keeper wallet with Base Sepolia ETH

## 1. Deploy contracts

```sh
export BASE_SEPOLIA_RPC=https://sepolia.base.org
export PRIVATE_KEY=0x...          # deployer
# optional: OWNER / GUARDIAN / TREASURY (default: deployer)
npm run deploy:base-sepolia
```

Writes and enriches `deployments/base-sepolia.json`. The checked-in [manifest](../deployments/base-sepolia.json) points to the live demo; a new broadcast replaces it locally. Template: [`deployments/base-sepolia.example.json`](../deployments/base-sepolia.example.json).

Manual forge:

```sh
cd contracts
DEPLOYMENT_OUT=../deployments/base-sepolia.json \
  forge script script/DeployBaseSepolia.s.sol \
  --rpc-url $BASE_SEPOLIA_RPC --broadcast --private-key $PRIVATE_KEY -vvvv
cd .. && npm run enrich:base-sepolia
```

## 2. Host the keeper

```sh
cd keeper
cp .env.base-sepolia.example .env
# set KEEPER_KEY, confirm DEPLOYMENT path and RPC_URL
npm install && npm start
```

For Fly (from repo root, after `base-sepolia.json` exists):

```sh
fly apps create breakwater-keeper
fly volumes create keeper_data --region iad --size 1 -a breakwater-keeper
fly secrets set KEEPER_KEY=0x... RPC_URL=https://sepolia.base.org -a breakwater-keeper
fly deploy -a breakwater-keeper --config keeper/fly.toml --dockerfile keeper/Dockerfile
```

Status + activity share port 8080: `https://<app>.fly.dev/healthz`, `/activity`, `/stats`.

Then:

```sh
INDEXER_URL=https://<app>.fly.dev KEEPER_URL=https://<app>.fly.dev npm run enrich:base-sepolia
```

### Keeper (GitHub Actions)

Add a repository Actions secret named `KEEPER_KEY` with a fresh test wallet's
private key (fund the wallet with about 0.05 Base Sepolia ETH for gas). The
workflow runs on the default branch (`main`) and checks out the keeper and its
deployment manifest from `xlayer-readiness`. It runs a tick and risk round about
every five minutes, sometimes later. Use **Actions → Base Sepolia keeper → Run
workflow** to run it manually. It scans account history through
`https://base-sepolia-rpc.publicnode.com` with a maximum 50,000-block window.

This mode does not host an HTTP server. The Activity feed stays empty unless
you also host a long-running indexer and configure its URL in the app.

## 3. Build and host the app

```sh
npm run build:app:base
# static files in app/out — deploy to Vercel/Netlify/any static host
```

Or:

```sh
cd app
BREAKWATER_DEPLOYMENT=../deployments/base-sepolia.json npm run build
```

## 4. User smoke checklist

1. MetaMask → add/switch **Base Sepolia** (HTTPS RPC `https://sepolia.base.org`)
2. Get test ETH from a faucet
3. Open the app → Connect browser wallet → accept terms
4. **Get test USDC + xStocks** (24h cooldown)
5. Set up account (sequential txs) → create a small plan
6. Confirm a tick lands in Activity if an indexer is hosted (and check keeper `/healthz` when available). With GitHub Actions, check the run log for the tick and its transaction hash instead.
7. Cash out a small amount; check LTV / safe-until

## Honest limits

| Real | Demo |
| --- | --- |
| Guard netlists C1–C4 | Yes (MockProcessor) |
| Morpho / xStocks / Chainlink | Mocked |
| TapeOut silicon / DeWEB | Not on Base |
| EIP-7702 one-tx onboard | Sequential / batch for injected wallets |
