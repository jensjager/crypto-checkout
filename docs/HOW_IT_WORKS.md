# How the DEMO Blockchain Checkout Works

This note describes how the local `DEMO` checkout works in code, using one `1.5 DEMO` order (`COURSE-001`) as the running example.

## 1. Layers and Actors

- **Smart contracts (`contracts/`):** `DemoToken.sol` (ERC-20, 18 decimals) and `PaymentProcessor.sol` (order ledger, direct settlement, and refunds).
- **Local node (`Hardhat`):** Local EVM network at `http://127.0.0.1:8545` (`chainId 31337`).
- **Web app (`web/src/`):** Vue 3 + ethers v6 frontend connected to MetaMask.

| Actor | Starting `DEMO` balance (`scripts/deploy.mjs`) | Role |
|---|---|---|
| **Merchant** | `0 DEMO` (plus local test ETH for gas) | Creates orders, receives payments directly, approves refund spending if needed, and issues full refunds. |
| **Customer** | `20 DEMO` (plus local test ETH for gas) | Looks up `Open` orders, approves spending if needed, and pays. Any non-merchant account with `DEMO` and allowance can pay. |

## 2. Smart Contracts (`contracts/`)

### `DemoToken.sol`
Standard OpenZeppelin `ERC20("Demo Token", "DEMO")` with 18 decimals. At deployment, `scripts/deploy.mjs` mints the fixed supply (`20 DEMO`) to the deployment `customerAddress`.

### `PaymentProcessor.sol`
Holds immutable `token` and `merchant` addresses and maps `bytes32` order IDs to `Request { uint256 amount; address payer; Status status; }`.

- **Status values:** `0 = None`, `1 = Open`, `2 = Paid`, `3 = Refunded`.
- **Where the order ID comes from:** `PaymentProcessor.sol` never receives or hashes the string `"COURSE-001"`. The browser converts the trimmed reference into a 32-byte ID in `orderId(label)` (`web/src/chain.js`) using ethers `id(text)` (`keccak256` of UTF-8 bytes).
- **Execution order in `pay(bytes32 id)` and `refund(bytes32 id)`:** Both follow Checks-Effects-Interactions:
  1. **Checks:**
     - `pay(id)` requires `status == Open` (`None`, `Paid`, and `Refunded` revert) and `msg.sender != merchant`. Any non-merchant account can pay, not only `customerAddress` from `deployment.json`.
     - `refund(id)` requires `msg.sender == merchant` and `status == Paid` (`None`, `Open`, and `Refunded` revert). It always reads `request.amount` and `request.payer` from storage.
  2. **State update:** `pay(id)` sets `status = Status.Paid` and `payer = msg.sender`. `refund(id)` sets `status = Status.Refunded` while preserving `request.amount` and `request.payer`.
  3. **Token transfer:** `pay(id)` calls `token.safeTransferFrom(msg.sender, merchant, request.amount)`. `refund(id)` calls `token.safeTransferFrom(merchant, request.payer, request.amount)`. No tokens sit in the processor contract.
  4. **Event emission:** `pay(id)` emits `PaymentRecorded(id, msg.sender, request.amount)`; `refund(id)` emits `RefundRecorded(id, request.payer, request.amount)`.
- **If the token transfer fails:** Because EVM transactions are atomic, a reverted `safeTransferFrom` (for example due to insufficient allowance or insufficient `DEMO` balance) rolls back the entire transaction. On a failed `pay()`, the order stays `Open` with `payer == address(0)`. On a failed `refund()`, the order stays `Paid`, balances and prior allowance stay unchanged, and no `RefundRecorded` event is emitted.

## 3. When Approvals Are Required

`PaymentProcessor` pulls tokens with `safeTransferFrom`, which spends from the caller's existing ERC-20 allowance (`token.allowance(owner, processorAddress)`).

- **Customer payment:** If the customer's existing allowance to `PaymentProcessor` is `< 1.5 DEMO` (for example `0`), the customer must call `DemoToken.approve(processorAddress, 1.5 DEMO)` before `pay()`. Approval does not change balances or mark the order `Paid`. Once `pay()` transfers `1.5 DEMO`, the allowance decreases by `1.5 DEMO` (from `1.5` to `0`, or from `3` to `1.5` if `3 DEMO` was approved earlier). If the customer already has allowance `>= 1.5 DEMO`, `requiresApproval` in `web/src/composables/useOrder.js` is `false` and **Pay 1.5 DEMO** is enabled without a second approval.
- **Merchant refund:** Because payment settles directly to the merchant, `PaymentProcessor` also needs the merchant's ERC-20 allowance to pull `1.5 DEMO` back. If merchant allowance is `< 1.5 DEMO`, the merchant signs `approve` (`Approve refund spending`) first—which leaves the order `Paid` and balances at `18.5` and `1.5`—and then calls `refund()`. If the merchant already granted `>= 1.5 DEMO` allowance (for example `3 DEMO` covering two orders), `Refund 1.5 DEMO` is enabled directly without another approval.

## 4. Reload Recovery, Receipt Verification, and Timing

- **Order state vs. transaction hashes after reload:** `getRequest(id)` returns only `(amount, payer, status)`. Transaction hashes are **not** stored in Solidity state. After a reload or fresh lookup, `useOrder.js` (`refresh()`) reads `getRequest(id)` and queries EVM event logs from `deploymentBlock`: `PaymentRecorded(id)` for `paymentHash` and (when `status == 3`) `RefundRecorded(id)` for `refundHash`. Merchant history in `usePayments.js` (`fetchHistory()`) likewise queries `PaymentRecorded()` and `RefundRecorded()` logs. `localStorage` (`web/src/services/storage.js`) stores only the last looked-up order label, in-flight `pending/<address>` submissions, and local timing measurements.
- **Strict receipt checks (`matchingReceipt` in `web/src/chain.js`):** Verifies status `1`, matching transaction hash, sender (`owner`), contract target (`tokenAddress` for `approve`, `processorAddress` for `create`/`pay`/`refund`), and the exact event (`RequestCreated`, `Approval`, `PaymentRecorded`, or `RefundRecorded`) for that order ID, payer, and amount. Incomplete saved browser data never verifies a receipt automatically.
- **Browser-render timing (`NFR3`):** Recorded by `checkPending()` in `web/src/composables/usePayments.js` (with `isOrderVisibleAsPaid()` in `web/src/App.vue`) and displayed in `web/src/components/ObservationsTable.vue` (`Local test observations`). The timer starts with `performance.now()` when `checkPending()` receives a receipt, refreshes the order, waits for Vue (`nextTick`) and two browser animation frames, and records elapsed milliseconds only for a live `pay` in a visible tab where the active account matches `tx.owner` and the DOM renders `Paid` for that order ID. It excludes MetaMask confirmation, block mining, and the time before the next receipt poll (scheduled every 800 ms) before `checkPending()` finds the receipt.

## 5. Security Checks and Prototype Limits

- Automated tests in `test/payment.test.mjs` verify: merchant-only creation and refunds, rejection of a second customer paying an already-paid order, rejection of paying or recreating a `Refunded` order, preservation of `Open`/`Paid` state and prior allowances on failed transfers, refunding the actual `payer` rather than `deployment.json`'s initial customer, and strict `matchingReceipt` evidence separation.
- **Real-world limit:** On-chain records prove token transfers (`Customer -> Merchant` and `Merchant -> Customer`). The blockchain cannot prove whether off-chain goods were unavailable or delivered.
