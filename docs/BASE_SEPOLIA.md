# Base Sepolia public demo

Breakwater on Base Sepolia (84532) ships as a **mock-stack MVP**: real C1–C4 netlists on a `MockProcessor`, mock USDC / NVDAx / SPYx, mock Morpho + vault + DEX, and a capped `TestnetFaucet`. Users complete onboard → plan → buy → cash out → trim with MetaMask. This is not real yield or stocks.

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

Writes and enriches [`deployments/base-sepolia.json`](../deployments/base-sepolia.json) (gitignored until you force-add it after a real broadcast). Template: [`deployments/base-sepolia.example.json`](../deployments/base-sepolia.example.json).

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
6. Confirm keeper `/healthz` is ok and a tick lands in Activity
7. Cash out a small amount; check LTV / safe-until

## Honest limits

| Real | Demo |
| --- | --- |
| Guard netlists C1–C4 | Yes (MockProcessor) |
| Morpho / xStocks / Chainlink | Mocked |
| TapeOut silicon / DeWEB | Not on Base |
| EIP-7702 one-tx onboard | Sequential / batch for injected wallets |
