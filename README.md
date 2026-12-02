# DEMO checkout

A local blockchain checkout for one merchant and one test token (`DEMO`). The merchant creates an order. A customer approves spending if needed and pays it directly to the merchant. If the item is unavailable, the merchant can approve refund spending if needed and issue a full refund back to the original payer.

Open the folder containing `package.json` and run the automated tests first. The tests start their own local node.

## 1. Run the automated checks

Install Node.js 24 LTS with npm (tested with Node 24.22.3; see `.nvmrc`). From the folder containing `package.json`:

```sh
node --version
npm ci
npm run compile
npm test
```

`npm test` compiles the contracts and starts a short-lived local Hardhat node. Look for 16 passing tests: 12 contract integration tests, two frontend composable tests and two payment link tests.

## 2. Run the fresh MetaMask demo

Because `PaymentProcessor` was updated with `refund(bytes32 id)`, start a fresh local node and deploy the new contracts. Do not reuse an older deployed processor address.

Use a browser profile with MetaMask and two **test accounts**: one merchant and one customer. Copy their two **public account addresses**. Never paste seed phrases or private keys.

**Terminal A** — start the local chain:

```sh
npm run chain
```

**Terminal B** — compile, deploy with both public addresses (merchant first), and start the web app:

```sh
npm run compile
npm run deploy -- MERCHANT_PUBLIC_ADDRESS CUSTOMER_PUBLIC_ADDRESS
npm run dev
```

`deploy` writes the new contract addresses to `web/public/deployment.json`, funds both accounts with local test ETH for gas, and mints 20 DEMO to the customer (merchant starts with 0 DEMO).

Open **http://127.0.0.1:5173** in your browser. In MetaMask, select or add the local network (RPC `http://127.0.0.1:8545`, chain ID `31337`, symbol `ETH`) and connect both test accounts.

1. **Create (Merchant):** Select the merchant account. Enter order reference `COURSE-001` and amount `1.5`, click **Create request**, and confirm in MetaMask. Once the order appears as **Open**, click **Copy payment link**. If the browser blocks clipboard access, copy the URL from the field that appears.
2. **Approve (Customer):** Open the copied link in a second browser profile on the same machine, or switch to the customer account and open it in a new tab. The order opens without a wallet signature. You can also look it up by reference. If customer allowance is below `1.5 DEMO`, click **Approve spending** and confirm; the order stays **Open** and the customer still has **20 DEMO**. (If existing allowance already covers `1.5 DEMO`, the app skips this step.)
3. **Pay (Customer):** Click **Pay 1.5 DEMO** and confirm. The order changes to **Paid**, showing the customer as payer and the **Payment transaction** hash. Balances become **18.5 DEMO** (customer) and **1.5 DEMO** (merchant).
4. **Approve refund spending (Merchant):** Switch MetaMask back to the merchant account. `COURSE-001` shows **Paid**, `1.5 DEMO`, and the original payer. If merchant allowance is below `1.5 DEMO`, click **Approve refund spending** and confirm; the order stays **Paid** and balances remain **18.5 DEMO** and **1.5 DEMO**. (If existing merchant allowance already covers `1.5 DEMO`, **Refund 1.5 DEMO** is enabled directly.)
5. **Refund (Merchant):** Click **Refund 1.5 DEMO** and confirm. The order changes to **Refunded** and displays both **Payment transaction** and **Refund transaction** hashes. Balances return to **20 DEMO** (customer) and **0 DEMO** (merchant).
6. **Reload:** Refresh the browser and look up `COURSE-001`. Both roles reconstruct **Refunded**, the original payer, and both transaction hashes from `getRequest(id)` and the `PaymentRecorded` / `RefundRecorded` event logs. Merchant **Recent payments** keeps the payment record marked **Refunded** with the refund hash.

The link carries the case-sensitive order reference and a fingerprint of the deployment. The checkout reads the price, recipient and status from the configured contracts. A link from an earlier deployment shows an error, even if the same reference exists again. You can reopen the original link after payment or refund to see the current record. A localhost link works for browser profiles that can reach the same local app and node.

Order references are case-sensitive. `orderId(label)` in `web/src/chain.js` hashes the trimmed label with `keccak256` before sending the `bytes32` ID to `PaymentProcessor`.

## 3. What to record for the course

- **Correctness:** Record balances and order state after creation, customer approval, payment, merchant refund approval, and refund.
- **Adversaries:** `test/payment.test.mjs` covers unauthorized order creation and refunds, a second customer trying to pay an already-paid order, double refund, paying/recreating a `Refunded` order, insufficient allowance or balance on both pay and refund, wrong-order/wrong-action receipts, and refunding a non-default customer account.
- **Gas:** `npm test` writes one sample per operation to `evidence/contract-gas.json`. Gas measures execution work, not euros or wall-clock time.
- **Interface timing:** Keep the browser tab visible during a live customer payment and expand **Local test observations** (`ObservationsTable.vue`). `checkPending()` in `web/src/composables/usePayments.js` measures only browser-render time from receipt discovery to the visible **Paid** status (excluding MetaMask confirmation, mining, and polling delay).
- **Manual checks:** Record your own MetaMask observations in `docs/CHECKS.md` (preserving existing historical rows).

## Find the code

| File | What to look for |
|---|---|
| `contracts/DemoToken.sol` | Fixed-supply ERC-20 test token (`DEMO`, 18 decimals). |
| `contracts/PaymentProcessor.sol` | `Open -> Paid -> Refunded` lifecycle, `merchant`-only create/refund, direct `SafeERC20` settlement. |
| `test/payment.test.mjs` | 12 contract integration tests on a temporary local Hardhat node. |
| `test/frontend.test.mjs` | 2 frontend composable & receipt-verification tests against the local node. |
| `web/src/App.vue` | Single-page checkout wiring wallet state, order lookup, actions, and render check. |
| `web/src/chain.js` | ABIs, unit parsing, deployment check, and strict `matchingReceipt` validation. |
| `web/src/composables/usePayments.js` | Transaction signing, pending-state persistence, refund/payment verification, and timing. |
| `scripts/deploy.mjs` | Local deployment and `web/public/deployment.json` generation. |

**Common setup issues.** “Checkout unavailable” means the local node stopped or `deployment.json` is stale; run `npm run chain` and `npm run deploy`, then reload. If **Refund** is disabled on a Paid order, check that you switched to the merchant account, approved refund spending, and still hold enough DEMO.

This prototype has no oracle, database, partial refunds, order cancellation, expiry, product delivery check, or public network deployment. See [the verification notes](docs/VERIFICATION.md) for the checks run on this copy.
