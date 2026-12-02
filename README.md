# DEMO checkout

A merchant creates a fixed-price order and shares its payment link. A customer pays with DEMO on a local Hardhat chain. The merchant receives the tokens directly and can issue one full refund to the wallet that paid.

## Run the tests

Use Node.js 24 (the tested version is in `.nvmrc`). From the folder containing `package.json`, run:

```sh
npm ci
npm test
```

The first run downloads dependencies and the Solidity compiler. The tests compile the contracts and start their own Hardhat node. The 16 cases cover the contracts, frontend state and payment links. The run writes a gas sample to `evidence/contract-gas.json`.

## Try a purchase and refund

Use two MetaMask test accounts. Copy their public addresses, merchant first.

1. In the first terminal, run `npm run chain` and leave it running.
2. In a second terminal, compile, deploy and start the website. Replace both placeholders with your public addresses.

   ```sh
   npm run compile
   npm run deploy -- MERCHANT_PUBLIC_ADDRESS CUSTOMER_PUBLIC_ADDRESS
   npm run dev
   ```

3. Open **http://127.0.0.1:5173**. In MetaMask, select the network with RPC URL `http://127.0.0.1:8545`, chain ID `31337` and currency symbol `ETH`. Deployment gives the customer 20 DEMO and funds both accounts with local test ETH for gas.
4. As the merchant, create `COURSE-001` for `1.5` DEMO. When the order shows **Open**, choose **Copy payment link**. If clipboard access is blocked, copy the URL from the field.
5. Open the link as the customer, using a second browser profile on the same machine or switching accounts and opening a new tab. Check the merchant and price. Approve spending if prompted, then choose **Pay 1.5 DEMO**. Approval leaves the order Open. Payment changes it to **Paid** and leaves the customer with 18.5 DEMO.
6. As the merchant, look up the paid order. Approve refund spending if needed, then choose **Refund 1.5 DEMO**. Reopen the link as the customer. It should show **Refunded**, both transaction hashes, and a balance of 20 DEMO.

References are case-sensitive. A link identifies the order and its deployment. The app reads the merchant, price and status from the contracts. Restarting the chain and redeploying starts a fresh checkout. Use a new link even if you reuse the order reference.

If the page says **Checkout unavailable**, check that the node is running, deploy against that node and retry. For a disabled refund, check the selected merchant, the Paid status, the merchant's DEMO balance and the refund allowance. Run `npm run build` after deployment to generate the production client in `web/dist/`.

## Code and course evidence

- [How the checkout works](docs/HOW_IT_WORKS.md) explains order states, allowances, receipt verification and the receipt-to-display timing measurement.
- [PaymentProcessor.sol](contracts/PaymentProcessor.sol) enforces the purchase and refund rules. [DemoToken.sol](contracts/DemoToken.sol) defines the token.
- [App.vue](web/src/App.vue) connects the wallet, order lookup and transaction actions. [usePayments.js](web/src/composables/usePayments.js) submits transactions and tracks pending receipts.
- [Verification notes](docs/VERIFICATION.md) record the tested revisions and environments. [Manual checks](docs/CHECKS.md) contains the MetaMask worksheet.

The prototype supports one merchant and full refunds. Product delivery, disputes, partial refunds and public deployment are outside its scope.
