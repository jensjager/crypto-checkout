# Checks run on the supplied implementation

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
