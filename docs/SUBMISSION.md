# Submission draft

For X Layer TapeOut Accelerate (Build X series). Due **Dec 7, 2026, 23:59 UTC** (Dec 8, 05:29 IST). Team target: Dec 6.

**Fill in every `[TODO]` before submitting, and only claim what is live by then.** As of Dec 2, we have found no public
deployment, and the current contracts do not work with the X Layer vault (see [XLAYER.md](XLAYER.md)).

## Links and IDs

| Item | Value |
| --- | --- |
| TapeOut processor | `0x57F319CF056F72F48cF1dbb670F2A3DB007Aa355` (planned; confirm after tape-out) |
| Circuit IDs (C1, C2, C3, C4) | [TODO] |
| GuardRouter | [TODO] |
| PlanManager | [TODO] |
| App | [TODO] |
| DeWEB edition (opened through TapeKit) | [TODO] |
| Demo video (3 minutes at most) | [TODO] |
| Code | https://github.com/isthatananya/breakwaterr ([TODO] check that judges can open it) |
| Example guard decision (transaction) | [TODO] |

## One line

Breakwater is an autopilot for tokenized US stocks on X Layer, where on-chain circuits must approve every buy, borrow
and automatic trim.

## Description

**The problem.** People outside the US who hold stablecoins can now buy and borrow against tokenized US stocks on
chain. But the US market closes on weekends and holidays, and a stock can open on Monday far below Friday's close. A
loan that looked safe on Friday can be liquidated before its owner can react. Most apps handle this with a warning, or
with a backend rule that users cannot check.

**What Breakwater does.**

- **Autopilot:** choose an amount, up to three stocks and a schedule. Idle USDC is designed to earn yield in a Morpho
  vault until each buy.
- **Cash out without selling:** borrow USDC against your stocks, up to a limit that gets stricter before the market
  closes.
- **Automatic trims:** before weekends and holidays, Breakwater lowers risky loans. It uses vault cash first, and sells
  only as much stock as it needs to.
- **Exits are never blocked:** withdrawing, repaying and closing an account all skip the guard. Tests show they work
  even if the processor is dead.

**How it uses TapeOut.** Four circuits hold the risk rules in logic gates. Solidity supplies the facts, such as price,
time and loan size, and the circuits make the decision.

| Circuit | Decides | Size |
| --- | --- | --- |
| C1 TradeGuard | Whether a buy can go ahead | 51 NAND |
| C2 SessionClock | Whether the US market is open, closing soon or closed, including holidays and daylight saving time | 98 NAND |
| C3 LeverageGuard | Whether a loan is allowed, and when one must be trimmed | 135 NAND |
| C4 Breaker | Whether new buys and loans are paused, using a latch that remembers the pause | 7 NAND + 1 LATCH |

Every possible input to C1, C2 and C3 is tested (2^17, 2^13 and 2^19 combinations), and so is every state and input of
C4. Changing a circuit takes 24 hours, so users can see the change coming. Each decision is recorded on chain with its
circuit ID, and the app explains it in plain English. Anyone can trigger a due buy or trim, so users do not depend on
our keeper.

**Who it is for.**

- **Regular savers** who hold stablecoins and want to buy US stocks on a schedule.
- **Stock holders** who need cash but do not want to sell.

It is not for US persons, and xStocks restrict other countries and some types of investor. [TODO] Describe the target
market only after the eligibility check in [XLAYER.md](XLAYER.md).

**Business model.**

| Fee | Rate | Status |
| --- | --- | --- |
| Each scheduled buy | 0.25% | Built |
| Each borrow | 0.20%, once | Built |
| Vault yield | 10% of the yield | Planned, not built |
| Withdraw, repay, close | Free | Built |

In the PRD's example, a user buys $200 of stock a week and borrows $1,000 once a year. They pay **$28.00 a year** in
built fees ($26.00 + $2.00). The planned yield fee would add about $1.50. These are estimates, not results. Later, other
apps could pay to use the guard circuits.

**Why users would stay.** Plans run on their own, idle cash stays in one place, and users can check the rules that
protect them.

**What works today.** [TODO] Update this just before submitting, and keep only what is true.

- **Works on a local test chain with mock tokens:** setup, scheduled buys, cash out, automatic trims, exits, the
  activity feed and the status page.
- **Tested on a fork of X Layer:** all four circuits on the real processor (run before Dec 2), and converting USDT0 to
  USDC.
- **Live on X Layer:** [TODO] list only what has been deployed and tested.
- **Not audited.** Use small amounts.

## Demo video script (up to 3:00)

Run the time-compressed scenes on a **new** local stack. The script stops if the demo has already run on that chain.

```sh
npm run dev
# In a second terminal:
cd keeper
node scripts/demo.ts --pause 6000
```

If port 3000, 8080, 8090 or 8545 is busy, add `--port-offset=2` to `npm run dev` and give the demo the matching chain
and file:

```sh
npm run dev -- --port-offset=2
# In a second terminal:
cd keeper
node scripts/demo.ts --pause 6000 --rpc http://127.0.0.1:8547 --deployment ../deployments/local-2.json
```

Open the app, connect as **Alice**, and keep the dashboard open while the demo runs. Show **"Local simulation, mock
tokens"** on screen during these scenes.

| Time | Show | Say |
| --- | --- | --- |
| 0:00 to 0:20 | Landing page | "People around the world save in stablecoins and want US stocks. But if they borrow against those stocks, the weekend can wipe them out." |
| 0:20 to 0:50 | Set up an account, create a weekly plan, then open the plain-English guard rules | "Choose an amount, your stocks and a schedule. You keep control, and you can read every rule before you start." |
| 0:50 to 1:15 | Demo scene 1: four weekly buys, with each guard decision in the activity feed | "Here, time is sped up. A circuit has to approve every buy." |
| 1:15 to 1:40 | Demo scene 2: cash out at 35% LTV, and show the "safe until" time. The unguarded twin borrows the same amount | "Need cash? Borrow without selling. Breakwater shows when your limit will get stricter." |
| 1:40 to 2:20 | Demo scenes 3 and 4: the Friday trim to 25%, then Monday's simulated 45% drop | "On Friday, the circuit orders a trim. On Monday, the price drops 45% in our simulated market. The unguarded loan can be liquidated. The Breakwater loan is still safe." |
| 2:20 to 2:45 | Explorer: processor, circuit IDs and a real guard decision. Then open the DeWEB edition through TapeKit | "The rules aren't a promise. They're gates on-chain, and anyone can check them." [TODO] Only use this scene once it is live. |
| 2:45 to 3:00 | Fees and who it is for | "0.25% per buy, 0.20% per loan, and leaving is always free. That's Breakwater." |

**Keep the claim accurate:** the 45% drop uses a simulated 62.5% LLTV. On the real 77% wTSLAx market, the unguarded
twin would survive it. Keep "in our simulated market" in the voiceover, or update the demo as described in
[XLAYER.md](XLAYER.md#lltv-and-the-demo).

## Final checks

- [ ] No `[TODO]` is left, and everything we say is live is live
- [ ] `npm run check:xlayer` shows 0 failures
- [ ] The addresses, circuit IDs and links match in the README, on the About page and in the form
- [ ] The app, DeWEB, video and code links open in a private browser window
- [ ] The video is no longer than 3:00, and the simulated scenes are labelled
- [ ] The text says that Breakwater is unaudited and lists who cannot use it
- [ ] Someone other than the writer has read it before we submit on Dec 6
