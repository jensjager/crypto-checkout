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

## Refund extension checks (run on fresh deployment)

Date and environment: (fill in)   Node / Hardhat / solc: (fill in)   Browser / wallet: MetaMask (chain 31337)

| Check | Expected observation | Actual observation or transaction |
|---|---|---|
| R1: merchant approves refund spending | Order stays Paid. Balances stay 18.5 DEMO (customer) and 1.5 DEMO (merchant). Merchant **Refund 1.5 DEMO** becomes enabled. | |
| R2: merchant confirms full refund | Order becomes Refunded. Balances return to 20 DEMO (customer) and 0 DEMO (merchant). Both Payment transaction and Refund transaction hashes appear with clear labels. | |
| R3: reload after refund | Reloading and looking up the order still shows Refunded, original payer, Payment transaction hash, and Refund transaction hash. Recent payments keeps the payment record marked Refunded with the refund hash. | |
| R4: existing refund allowance | On a second paid order when merchant allowance already covers the amount, **Refund** is enabled directly without a second approval. | |
| R5: customer view & terminal state | Switching to the customer account on a Refunded order shows Refunded and both transaction hashes, with no Pay or Refund controls. | |
| R6: insufficient merchant balance | If the merchant holds less DEMO than the order amount, the UI shows “Insufficient DEMO to refund this order.” and disables refund actions. | |
| R7: declined refund or adversary checks | Declining in MetaMask leaves the order Paid with no submitted tx. Non-merchant refund, double refund, and re-paying a refunded order are rejected by `PaymentProcessor` (covered in `test/payment.test.mjs`). | |

Refund gas used (from your run or `evidence/contract-gas.json`): approve refund ________ / refund ________

Payment vs. refund transaction hashes:
- Payment tx:
- Refund tx:
