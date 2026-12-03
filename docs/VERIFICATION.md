# Checks run on the supplied implementation

## Receipt, history and build regressions (3 December 2026)

The updated suite contains 24 cases. Eight additions cover payment verification after a refund, event pagination, partial history failures and retry, overlapping lookups, the latest ten merchant payments, and Sepolia build inputs. The delayed-receipt case also checks that the wrong order, amount and payer are rejected.

The local production build and a configured Sepolia build passed with Node 24.22.3. An independent simulator run used chain ID 11155111 and the Sepolia deployment command. After the merchant issued 5 DEMO, the customer paid 1.5 and returned to 5 after refund. The original payment receipt still verified. A public Sepolia transaction and a two-device wallet demonstration remain to be recorded.


On 20 November 2026 the implementation was checked on Linux with Node 24.22.3, npm 11.9.0, Hardhat 3.22.0, Solidity 0.8.28 and OpenZeppelin Contracts 5.4.0. The dependency lockfile is included. These observations describe the supplied copy. The student's own runs belong in the continuous report.

## Contracts

Both Solidity contracts compiled for the Cancun EVM target. All six integration tests passed on a fresh local Hardhat chain (ID 31337):

1. A non-merchant could not create an order. Zero amounts and duplicate IDs were rejected.
2. Approval on a 1.5 DEMO order did not pay it. Payment changed balances from 20 and 0 to 18.5 and 1.5, recorded the customer's address and left another order open. The actual frontend receipt check rejected evidence for the wrong order and an approval submitted as evidence of payment.
3. A funded second customer with enough allowance could not overwrite an already paid order.
4. Missing or insufficient allowance left the request and DEMO balances unchanged.
5. Insufficient DEMO with sufficient allowance left the request, balances and prior allowance unchanged.
6. Merchant self-payment and payment of an unknown order were rejected.

One test receipt per operation gave the following gas usage: request creation **68,388**, approval **46,366**, payment **65,243**. These numbers describe this fixture and compiler configuration, not a general fee or a speed measurement.

## Deployment and interface

The deployment script was exercised with two explicit public addresses. The Vue production bundle was built with Vite. A separate UI check ran that bundle in an emulated browser DOM with an injected development wallet connected to a **real local Hardhat node**. This covered merchant and customer roles, creation of two orders, wrong-network blocking, insufficient balance, wallet rejection, reloading a pending approval, payment verification, reloading a paid order, and merchant payment history. The other order stayed open.

The checks did not exercise the actual MetaMask extension on a user's device. No real-browser receipt-to-display measurements are claimed here. Use the manual worksheet and the app's Local test observations for those checks. Replacing or cancelling a submitted transaction under a different hash from within the wallet is not automatically reconciled by this prototype. A missing receipt is left pending rather than reported as failed.

---

## Refund feature checks (1 December 2026)

Checked on Windows against an isolated local Hardhat node (`chainId 31337`) with Solidity `0.8.28` (`cancun` EVM target), Hardhat `3.22.0`, OpenZeppelin Contracts `5.4.0`, and ethers `6.17.0`.

### Automated contract and frontend checks (`node scripts/run-tests.mjs`)

All 14 automated tests passed:

1. **Contracts (`test/payment.test.mjs`, 12/12 pass):**
   - Preserved all 6 baseline tests for request creation, customer approval/payment, double-pay prevention, insufficient allowance/balance, and non-payer restrictions.
   - Full refund lifecycle on a `1.5 DEMO` order: merchant approval leaves status `Paid` and balances at `18.5` / `1.5`; `refund(bytes32 id)` returns balances to `20` / `0`, sets status to `Refunded`, and leaves the processor at `0 DEMO`.
   - Original payer refund: when a different funded customer pays an order, that payer receives the refund and the initial deployment customer receives nothing.
   - Permissions and terminal state: non-merchant refunds, unknown/Open order refunds, double refunds, re-paying a `Refunded` order, and recreating a `Refunded` order ID all revert with zero logs.
   - Failed refund preservation: insufficient merchant allowance and insufficient merchant balance (after spending proceeds) revert and preserve `Paid` status, balances, and prior allowance.
   - Evidence and strict receipt validation: `PaymentRecorded` and `RefundRecorded` have distinct transaction hashes; `matchingReceipt` rejects wrong-order, mismatched-payer, approval, payment, and incomplete-metadata receipts.
   - Existing allowance reuse: a merchant with sufficient allowance refunds a second order directly without a second `approve`.
   - Sample gas recorded in `evidence/contract-gas.json` for `1.5 DEMO`: `createRequest` **68,388**, `approve` **46,366**, `pay` **65,455**, `refundApprove` **46,366**, `refund` **43,654**.

2. **Frontend composables (`test/frontend.test.mjs`, 2/2 pass, emulated EIP-1193 provider + DOM shims):**
   - Exercised `useOrder` and `usePayments` against the local Hardhat node across order creation, payment, merchant refund approval, refund, reload reconstruction of both hashes and merchant history, incomplete saved browser data handling, rejected wallet prompts, wrong-network pausing, account-scoped pending state, and NFR3 live vs hidden-tab timing guards.

3. **Production build (`npm run build`):**
   - Built the Vue client bundle cleanly with Vite (`web/dist/`).

These automated and emulated checks do not replace manual MetaMask browser runs. Live MetaMask confirmation and real-browser NFR3 timing observations remain to be recorded by the user in `docs/CHECKS.md`.

---

## Documentation audit and verification re-run (2 December 2026)

Re-verified on Windows after auditing `README.md`, `docs/HOW_IT_WORKS.md`, `docs/CHECKS.md`, and `docs/VERIFICATION.md` against the source code:

- `npm run compile`: `No contracts to compile` (`solc 0.8.28`, `cancun` EVM target; note: inside the sandbox `npm test` timed out at `hardhat build` on `%LOCALAPPDATA%\hardhat-nodejs\Cache\compilers-v3\compiler-download-list`, so `npm run compile` ran unsandboxed and `node scripts/run-tests.mjs` ran in the sandbox against an isolated local Hardhat node).
- `node scripts/run-tests.mjs`: `14/14` tests passed in `16,831 ms` (`0` failed, `0` skipped) — `12/12` contract integration tests (`test/payment.test.mjs`) and `2/2` frontend composable/simulated EIP-1193 tests (`test/frontend.test.mjs`).
- Sample gas written to `evidence/contract-gas.json` (`1.5 DEMO`): `createRequest` **68,388**, `approve` **46,366**, `pay` **65,455**, `refundApprove` **46,366**, `refund` **43,654**.
- `npm run build`: Vite built `web/dist/` cleanly in `1.99 s` (`172` modules transformed).
- Live MetaMask extension clicks and browser screenshots remain to be performed manually by the student.

## Merchant payment links (2 December 2026)

The payment-link revision passed `npm test` on Linux with Node 24.22.3 (16 passed, zero failed or skipped). The original 14 tests still pass. Two additional tests cover link encoding, deployment identity and malformed or ambiguous links. The Vite production build succeeded.

A separate check used headless Chromium 149, the production build, a local Hardhat node and an injected test wallet. The merchant copied a link containing a case-sensitive reference with Unicode and URL punctuation. A second browser context opened it without a wallet and saw the on-chain merchant and price. Adding an amount or recipient to the URL did not change either displayed value. A customer with another order saved in the browser opened the link, approved and paid. After the merchant refunded it, reloading the original link showed Refunded and both hashes matched the payment and refund events.

The browser check also exercised clipboard fallback, an unknown reference, an incomplete link, manual lookup after a bad link, and retrying a failed deployment load. After redeploying and creating the same reference for a different price, the old link displayed a deployment error. This check used automated signing on Hardhat. The earlier timing series belongs to its original revision.

## Archived manual observations

# My implementation checks

Fill this in when you run the code yourself. Expected behaviour below is part of the design, not a claim about *your* run.

Date and environment: 2026-11-20, Windows, local Hardhat network   Node / Hardhat / solc: v24.13.0 / 3.22.0 / 0.8.28   Browser / wallet: MetaMask (chain 31337)

| Check | Expected observation | Actual observation or transaction |
|---|---|---|
| FR1: connect or select the wrong network | Correct account is shown. Wrong chain blocks the transaction. | Switched to Ethereum Mainnet (chain 1). Page showed "Wrong network (1). Select the local chain 31337 to send a transaction." Account was still displayed; no transaction was possible. |
| FR2: create an order as the merchant | Unique order for 1.5 DEMO becomes Open. Other accounts cannot create it. | COURSE-001 created by merchant 0xc4Ca…60D5. Order showed Open immediately. Gas: 68,388. |
| FR3: approve the amount | Order remains Open. DEMO balances stay at 20 and 0. | Approved 1.5 DEMO spending. Order stayed Open. Customer balance remained 20 DEMO. Gas: 46,366. |
| FR4: pay the order | Order becomes Paid. Payer matches the customer. Balances become 18.5 and 1.5. | COURSE-001 → Paid. Customer 18.5 DEMO, merchant 1.5 DEMO. Paid by 0x80080c…8eE9C. Tx: 0x781d3da372dab9d40cd1a0f95712b67244f6f7b2466c91262451254b3426b8c4. Gas: 65,243. |
| FR5: reload and check another order | Stored record survives reload. Unpaid order B stays Open even though A is paid. | Reloaded page. COURSE-001 still Paid with same tx hash. Merchant balance confirmed 1.5 DEMO. Recent payments listed the same transaction. |
| NFR1: check who signs | The checkout never requests or stores a private key. MetaMask asks for confirmation. | MetaMask prompted for confirmation on each action (create, approve, pay). No private key requested by the app. |
| NFR2: failed or repeated payment | The original payer, order state and DEMO balances remain unchanged. Test ETH for execution is separate. | Covered by automated tests (6/6 pass): a second customer trying to pay an already-paid order, insufficient allowance/balance, merchant self-payment, and unknown order all rejected with status 0. |
| NFR3: pay several fresh orders | Receipt-to-displayed-status time on this local run is at most 2,000 ms for each passing observation. | 1 observation listed in this cell: COURSE-001, 53 ms (under 2,000 ms target). Note: summary below also lists COURSE-002 (43 ms) from NFR5; the historical November notes do not explain why this cell was left at 1. |
| NFR4: decline, wait or fail | The screen distinguishes a wallet rejection, a pending transaction and an execution failure. | Clicked Reject in MetaMask during order creation. Page showed "Rejected in the wallet. No transaction was submitted." No crash, no partial state change. |
| NFR5: restart and redeploy | A new node and deployment can complete a fresh payment using the README steps. | Stopped chain and dev server, ran npm run chain + npm run deploy + npm run dev with same addresses. Created COURSE-002 for 1.5 DEMO on fresh chain. Payment completed: tx 0x430898e8a57dd26e4a91dca1532e948580c3e22638260a6c87165381772ae098. Old COURSE-001 no longer existed. |
| Limit: non-delivery | The record proves a token transfer. It contains no proof that goods were delivered. | |

20 November 2026 payment-only gas used: create 68,388 / approve 46,366 / pay 65,243. Receipt or evidence file from that run: tx 0x781d3da372dab9d40cd1a0f95712b67244f6f7b2466c91262451254b3426b8c4 (note: `evidence/contract-gas.json` is overwritten when `npm test` runs on the current refund version).

Interface timing observations (order, elapsed ms): COURSE-001 53 ms, COURSE-002 43 ms. Actual count: 2 (row NFR3 above recorded 1; the second observation corresponds to `COURSE-002` in NFR5, though the November notes do not explain the count mismatch). Conditions: local Hardhat node, localhost, MetaMask on chain 31337.

What failed or remained untested on 20 November 2026? `Limit: non-delivery` was left blank, and NFR2 adversary cases (a second customer trying to pay an already-paid order, insufficient allowance/balance, merchant self-payment, and unknown order) were verified by the automated test suite (6/6 pass) rather than live manual rejections, since the UI blocks invalid actions before signing. Refund checks below were added later and are not yet run manually.

---

