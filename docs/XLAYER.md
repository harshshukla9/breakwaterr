# X Layer launch notes

Read from mainnet, Morpho's API and Chainlink's feed directory on Dec 1 to 2, 2026 (UTC), and again on Dec 4. Prices and liquidity change,
so run this again before deploying. It is read-only and needs no key:

```sh
npm run check:xlayer
```

## Blocker: the vault does not work with PlanManager

**Do not deploy the current contracts with the Gauntlet vault.** Morpho's API lists only Vault V2 vaults on X Layer. In
[Vault V2](https://github.com/morpho-org/vault-v2/blob/main/src/VaultV2.sol), `maxWithdraw` always returns 0 by design.
Two depositors in the Gauntlet USDC Earn vault confirm it: one had about $80,000 and the other $2,577, and
`maxWithdraw` returned 0 for both.

`PlanManager` uses `vault.maxWithdraw(account)` as the account's cash, in four places:

| Where | What happens with a V2 vault |
| --- | --- |
| `executeTick` | Every buy is skipped with `SKIP_FUNDS` |
| `accountView` | The app shows $0 in the vault |
| `_delever` (trims) | Vault cash is never used, so trims go straight to selling collateral |
| `closeAll` | With any debt, it reverts with `InsufficientCash` unless the user agrees to sell collateral |

The local tests miss this because `MockVault.maxWithdraw` returns the real balance.

**Suggested fix, not made (contract owner's call):** read the balance as `vault.previewRedeem(vault.balanceOf(account))`.
Morpho's code documents this calculation for V2, and it is also valid for standard ERC-4626 vaults. Before relying on it:

- It is what the shares are worth, not what can be withdrawn right now. If the vault is short of cash, `withdraw` reverts.
  Decide what a buy and a trim should do then. A trim should fall back to selling collateral instead of reverting.
- Make the mock vault return 0 from `maxWithdraw`, and add a fork test against the real vault.
- `PlanManager` has only 1,963 bytes left before the contract size limit.

## Which stocks work

Checked Dec 4 with `npm run check:xlayer`, one deployment file per market:

| Token | Uniswap v3 price vs oracle | Morpho USDC market (largest) | Verdict |
| --- | --- | --- | --- |
| **wQQQx** | 0.06% for $50 and $500, 0.08% for $5,000 | LLTV 86%, about **$102,800** left to borrow | **Passes every check.** Best fit |
| **wTSLAx** | 0.02% for $50, 0.03% for $500, 0.13% for $5,000 | LLTV 77%, only about **$497** left to borrow | Buys work. Cash out only in very small amounts |
| **wGOOGLx** | +2.8% for $50, **+8.7% for $500** | LLTV 77%, about $18,900 left to borrow | Buys skipped; a $500 buy trips the Breaker |
| **wNVDAx** | No route on Dec 4 (Dec 2: +20% for $500) | LLTV 77%, about $25,800 left to borrow | Cannot be bought through Uniswap v3 |
| **wSPYx** | No route | LLTV 86%, about $218,800 left to borrow | Cannot be bought through Uniswap v3 |

Markets for wQQQx `0x0c852bb6…a9c2` (oracle `0x110e…A61c`), wGOOGLx `0xeb1d5993…5b3d`, wNVDAx `0x0c19a193…5601` and
wSPYx `0xdfd1a745…ddcc` all use IRM `0x5688…7E24`. The wQQQx feed is `0x70149e006a03dF3739B8C37E4d80145Dea4c09F6`.
Morpho also lists 62.5% markets (wNVDAx, wCRCLx, wSPCXx), all with little or no liquidity.

- **The planned NVDAx / SPYx basket does not work with the Uniswap v3 adapter.** We only checked Uniswap v3: direct
  USDC pools, and routes through USDT0. Another adapter, such as the OKX DEX aggregator the PRD mentions, might find
  better prices. That would be a new contract.
- **wNVDAx is a risk to everyone.** A buy limit of 0.5% only skips the buy, but a gap of more than 5% between the DEX
  and the oracle trips the Breaker, which pauses buys and borrows for **all** accounts. A $500 wNVDAx buy was 20% off
  on Dec 2, and wGOOGLx was 8.7% off on Dec 4. Do not list either with this route.
- **wQQQx is the only stock that does everything** on Dec 4: tight Uniswap prices and a deep 86% market. wTSLAx can be
  bought, but there is almost nothing to borrow against it.

### Use the wrapped tokens

Chainlink's X Layer feeds and Morpho's markets use wrapped tokens (`wTSLAx`), not the plain ones (`TSLAx`). Each wrapped
token holds plain tokens, and some are worth more than one share: 1 wSPYx was about 1.0075 SPYx, 1 wNVDAx about 1.0017
NVDAx, and 1 wTSLAx exactly 1 TSLAx. Never pair a wrapped token with a feed for the plain one.

## Addresses

| What | Address | Source |
| --- | --- | --- |
| USDC | `0xB6CEceAB302E2E4948951eE7843FC24E92933061` | Morpho API, and the vault's `asset()` |
| USDT0 | `0x779Ded0c9e1022225f8E0630b35a9b54bE713736` | Morpho API |
| Gauntlet USDC Earn (Vault V2) | `0x4802f950Ec247bcc9126ADF8e10ea025dEC3BB92` | Morpho API, on-chain |
| Morpho | `0xeb00C490E888286357dC5B0a35D37D9260D11Ab5` | Morpho API |
| wTSLAx | `0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171` | Morpho API, on-chain symbol |
| wNVDAx | `0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5` | Morpho API, on-chain symbol |
| wSPYx | `0xE7E553Cd128F0011777323A0b44a7b96EA1CB540` | Morpho API, on-chain symbol |
| wTSLAx / USD feed | `0xf35fE36ad2A24e8197A048135b3d1787b5665AB9` | Chainlink directory, on-chain description |
| wNVDAx / USD feed | `0x761FE3B4C1043862bB0c53F5fAAe19F159F6b303` | Chainlink directory, on-chain description |
| wSPYx / USD feed | `0xFf1Ad069D1500970e5f0e5375b011C24EA819950` | Chainlink directory, on-chain description |

All three feeds have 8 decimals. The directory marks them, and every other wrapped xStock feed on X Layer (ten in all,
rechecked Dec 4), **24/5** with a **24-hour heartbeat**, so prices can go stale
over a weekend. The guard then refuses new borrows and trims anything above 25% LTV.

`deployments/xlayer.example.json` holds the wTSLAx market, which `check:xlayer` compares with Morpho on-chain.

## LLTV and the demo

The PRD assumes 62.5%. The real markets are 77% (wTSLAx, wNVDAx) and 86% (wSPYx), so positions survive bigger falls:

| LTV | At 62.5% (PRD, local mocks) | At 77% | At 86% |
| --- | --- | --- | --- |
| 25% (Balanced, weekend) | 60.0% | 67.5% | 70.9% |
| 35% (Balanced, weekday) | 44.0% | 54.5% | 59.3% |

The demo's 45% gap **would not liquidate the unguarded twin** on a 77% market. Either say that the demo uses a simulated
62.5% market, or use a gap between the two numbers, such as 60% for a 77% market. `contracts/script/DeployLocal.s.sol`
sets the mock LLTV, so changing the local demo to 77% is a contract-side edit.

## EIP-7702 and OKX Wallet

**The chain supports EIP-7702** (checked Dec 4): `rpc.xlayer.tech` and `xlayerrpc.okx.com` both accept a signed type-4
transaction (an unfunded key gets "insufficient funds", the same answer as for a type-2 transaction),
`eth_estimateGas` accepts an `authorizationList`, and type-4 transactions are being mined, with EOAs holding
`0xef0100…` delegation code.

**What the app does with OKX Wallet:** browser wallets do not sign authorizations for another app's delegate, so the
one-transaction path to `BreakwaterAccount` runs only with the local dev account (`canSign7702`). With OKX Wallet the
app asks `wallet_getCapabilities` for atomic batching and sends `wallet_sendCalls` (the wallet's own 7702 account) if
it is offered, or one call at a time if not. Both paths are untested in OKX Wallet: run onboarding once with a small
amount on chain 196 and note which path the app picked.

## Country blocking

`app/vercel.json` sends visitors from blocked countries to `/unavailable.html`. It follows the issuer's
[restricted countries page](https://assets.backed.fi/legal-documentation/restricted-countries) (read Dec 2, 2026), plus
the UK (named on the issuer's [legal page](https://assets.backed.fi/legal-documentation)) and US territories. A second
rule covers Crimea, Sevastopol, Donetsk and Luhansk, by region code. It does not cover occupied parts of other regions.

- **It only works on Vercel,** with the project's root directory set to `app/`. Any other host needs its own rule.
  Vercel does not apply it in local development, so test it on the deployed site.
- **It does not cover** the DeWEB edition, direct contract calls, or visitors using a VPN. It does not replace the
  "not a US person" checkbox.
- **Get legal advice before launch:**
  - The issuer's legal page says its products are only for **qualified or professional investors**. The PRD is aimed at
    retail users.
  - **Nigeria and the Philippines** are on the issuer's list, and the PRD targets Africa and Southeast Asia.
  - India is not named on the issuer pages we read, but that does not mean it is allowed.
  - The issuer does not say its list is complete. Search results for Kraken's FAQ also list **Canada and Australia** as
    unavailable. That is a distributor's rule, we could not open the page, and neither country is blocked here.

## First deposit limit

`maxDepositUsd` in the deployment file limits the **first deposit in the app**. The example uses $200 as a placeholder,
so choose the real amount before launch. **The contracts do not enforce it.** Users can deposit more by calling them
directly, and it does not limit borrowing. A real cap per account needs a contract change.

## USDT0

If the deployment file has a `usdt0` section, onboarding can convert USDT0 to USDC before the deposit. It approves only
the amount being converted, allows 0.5% slippage and never accepts less than 99 cents per USDT0. The app's code was
tested on a local fork of X Layer: 200 USDT0 returned 199.81 USDC, no approval was left over, and a swap below its
minimum reverted. It has not been used on mainnet or with a real wallet.

## Launch order

1. Fix the vault problem and choose the stocks, then test both on a fork.
2. Get `npm run check:xlayer` to 0 failures.
3. Tape out C1 to C4 and deploy (see the README). Then call `listAsset` for each stock with its feed and heartbeat, and
   `setRoute` in both directions, because trims sell the collateral.
4. Copy `deployments/xlayer.example.json` to `deployments/xlayer.json` and fill in the new addresses, the circuit IDs
   and `startBlock`. Run `npm run check:xlayer` again.
5. Start two keepers, using `keeper/.env.xlayer.example` or `keeper/fly.xlayer.toml`. Give each its own funded key, and
   monitor `/healthz` on both.
6. Add the keeper URLs, then run `npm run build:app:xlayer` and host the app:

   ```sh
   INDEXER_URL=https://<keeper-host> KEEPER_URL=https://<keeper-host> npm run enrich:xlayer
   ```

   In PowerShell, set `$env:INDEXER_URL` and `$env:KEEPER_URL` first, then run `npm run enrich:xlayer`.
   `deployments/xlayer.json` is ignored by Git, so a Vercel build from GitHub will not have it. Build locally, or
   commit the file on purpose with `git add -f` (it holds only public addresses).
7. Go through the whole journey with a small amount, including EIP-7702 in OKX Wallet.
