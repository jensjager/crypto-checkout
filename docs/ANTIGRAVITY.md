# Use Antigravity as your project partner

The course report is the specification. The folder contains a working implementation to inspect and change. Give the IDE agent one milestone at a time. Start with a test and its expected outcome so you can judge whether an edit helped.

## First prompt: reproduce the checkout rules

> Read README.md, contracts/PaymentProcessor.sol and test/payment.test.mjs. Do not edit the code yet. Check my Node version, run npm ci and npm test in this folder, and report the actual result. Walk me through the 1.5 DEMO test: show the exact lines where permission changes, the customer's balance decreases, and the order becomes Paid. Ask me which of these happens on approval. Stop before starting the browser demo. If a command fails, show the first useful error and propose the smallest fix.

## Second prompt: demonstrate the browser flow

> Follow section 2 of README.md with me. I will provide two local test account public addresses and click the wallet confirmations myself. Start the local Hardhat chain, deploy both contracts, then run the Vue app. Help me create order COURSE-001 for 1.5 DEMO and record the balances and status at each step. Explain the separate jobs of MetaMask, ethers, Vue and PaymentProcessor as we reach them. Move on only after I can reproduce the result. Use the local chain only.

## Third prompt: explain the adversaries

> Map the three adversaries in README.md to a named test or an explicit limit of the prototype. Explain who is allowed to create an order, why the first payer's record survives a rejected second payment, and why a receipt for A does not pay B. Run the existing tests first. For an exercise, guide me in writing one new test where the customer already has enough allowance from a previous approval. Confirm that paying another open order works without a second approval. Let me predict the remaining allowance before showing the result.

## Fourth prompt: collect evidence

> Help me fill in docs/CHECKS.md using only results from my own local runs. Record the software versions, actual test count and separate gas values for creation, approval and payment. For the two-second interface target, show me where timing begins and ends. Label any missing observation “not measured”. Keep contract-test evidence separate from manual MetaMask checks. Draft a short implementation section only after we have the results, and accurately describe AI assistance.

## If the agent suggests a bigger rewrite

Keep the MVP to one merchant, a fixed DEMO supply, exact order amounts and one payment per order. Do not add a login server, price feed, database, real-money network or refunds to solve an unrelated setup issue. The project is small enough to discuss one contract function or one user action at a time.

**If you want to write the core yourself:** keep this copy as a working reference and make a second folder for practice. Ask the agent to show only the tests and function signatures for one feature. Implement it yourself in the practice copy, run the relevant test and compare the behaviour before looking at the reference. Start with merchant-only request creation.
