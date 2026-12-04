import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readArtifact } from '../scripts/read-artifact.mjs'
import { writeFile } from 'node:fs/promises'
import { ContractFactory, JsonRpcProvider, ZeroAddress, id, parseUnits, toQuantity } from 'ethers'
import { matchingReceipt } from '../web/src/chain.js'
import { verifySubmission } from "../web/src/services/verifySubmission.js"

// npm test starts its own fresh local node. Never run these against a public RPC.
const rpc = new URL(process.env.CHECKOUT_RPC_URL || 'http://127.0.0.1:8545')
if (!['localhost', '127.0.0.1', '[::1]'].includes(rpc.hostname)) throw Error('Local test node required')
const provider = new JsonRpcProvider(rpc.href, undefined, { cacheTimeout: -1, pollingInterval: 50 })
const units = value => parseUnits(value, 18)
const NONE = 0n, OPEN = 1n, PAID = 2n, REFUNDED = 3n
const merchantIndex = 0, customerIndex = 1, otherCustomerIndex = 2
let merchant, customer, otherCustomer, tokenArtifact, paymentArtifact

before(async () => {
  assert.equal((await provider.getNetwork()).chainId, 31337n, 'Expected the course development chain')
  const signers = await Promise.all(
    [merchantIndex, customerIndex, otherCustomerIndex].map(i => provider.getSigner(i))
  )
  merchant = signers[0]
  customer = signers[1]
  otherCustomer = signers[2]
  tokenArtifact = await readArtifact('DemoToken')
  paymentArtifact = await readArtifact('PaymentProcessor')
})
after(() => provider.destroy())

async function deploy(artifact, ...args) {
  const factory = new ContractFactory(artifact.abi, artifact.bytecode, merchant)
  const deployed = await factory.deploy(...args)
  await deployed.waitForDeployment()
  return deployed
}

async function mine(tx) {
  const receipt = await (await tx).wait()
  assert.equal(receipt.status, 1)
  return receipt
}

// Each test owns new contracts. Only ETH for development fees is shared.
async function fixture() {
  const token = await deploy(tokenArtifact, customer.address, units('20'))
  const processor = await deploy(paymentArtifact, token.target, merchant.address)
  return { token, processor }
}

async function record(processor, orderId) {
  return Array.from(await processor.getRequest(orderId))
}

async function snapshot(token, processor, orderId) {
  return Promise.all([
    record(processor, orderId), token.balanceOf(merchant.address), token.balanceOf(customer.address),
    token.balanceOf(otherCustomer.address), token.balanceOf(processor.target),
    token.allowance(customer.address, processor.target), token.allowance(otherCustomer.address, processor.target),
    token.allowance(merchant.address, processor.target)
  ])
}

// Send the transaction with gas supplied, so a wallet's gas estimate cannot be
// mistaken for a mined rejection. Hardhat may return a failed hash OR an RPC
// error after mining. In either case, demand a receipt for this exact call.
async function expectMinedRejection(contract, signer, method, args) {
  const before = BigInt(await provider.send('eth_blockNumber', []))
  const input = contract.interface.encodeFunctionData(method, args)
  let hash
  try {
    hash = await provider.send('eth_sendTransaction', [{
      from: signer.address, to: contract.target, data: input, gas: toQuantity(500000)
    }])
  } catch (error) {
    const block = await provider.send('eth_getBlockByNumber', ['latest', true])
    if (BigInt(block.number) <= before) throw error
    const tx = block.transactions.find(t => t.from.toLowerCase() === signer.address.toLowerCase()
      && t.to?.toLowerCase() === contract.target.toLowerCase() && t.input === input)
    if (!tx) throw error
    hash = tx.hash
  }
  const receipt = await provider.getTransactionReceipt(hash)
  assert.ok(receipt, 'Local node must automine the test transaction')
  assert.equal(receipt.status, 0, `${method} should be rejected`)
  assert.equal(receipt.logs.length, 0, 'A reverted call must not publish payment events')
}

test('FR2: only the merchant creates a new, positive-priced request', async () => {
  const { processor } = await fixture()
  const order = id('order-100')
  await expectMinedRejection(processor, customer, 'createRequest', [order, units('2')])
  await expectMinedRejection(processor, merchant, 'createRequest', [order, 0n])
  assert.deepEqual(await record(processor, order), [0n, ZeroAddress, NONE])
  await mine(processor.createRequest(order, units('2')))
  await expectMinedRejection(processor, merchant, 'createRequest', [order, units('5')])
  assert.deepEqual(await record(processor, order), [units('2'), ZeroAddress, OPEN])
})

test('FR3–5: approval leaves 1.5 DEMO unpaid, payment settles exactly once, evidence identifies its order', async t => {
  const { token, processor } = await fixture()
  const a = id('order-A'), b = id('order-B'), amount = units('1.5')
  assert.equal(await token.decimals(), 18n)
  const created = await mine(processor.createRequest(a, amount))
  await mine(processor.createRequest(b, amount))
  const approved = await mine(token.connect(customer).approve(processor.target, amount))
  assert.equal(await token.allowance(customer.address, processor.target), amount)
  assert.deepEqual(await record(processor, a), [amount, ZeroAddress, OPEN])
  assert.equal(await token.balanceOf(customer.address), units('20'))
  assert.equal(await token.balanceOf(merchant.address), 0n)

  const paid = await mine(processor.connect(customer).pay(a))
  assert.equal(await token.balanceOf(customer.address), units('18.5'))
  assert.equal(await token.balanceOf(merchant.address), amount)
  assert.equal(await token.balanceOf(processor.target), 0n, 'No tokens should sit in escrow')
  assert.equal(await token.allowance(customer.address, processor.target), 0n)
  assert.deepEqual(await record(processor, a), [amount, customer.address, PAID])
  assert.deepEqual(await record(processor, b), [amount, ZeroAddress, OPEN])

  const history = await processor.queryFilter(processor.filters.PaymentRecorded(a), paid.blockNumber, paid.blockNumber)
  assert.equal(history.length, 1)
  assert.equal(history[0].transactionHash, paid.hash)
  assert.deepEqual(Array.from(history[0].args), [a, customer.address, amount])
  assert.equal((await processor.queryFilter(processor.filters.PaymentRecorded(b), 0, paid.blockNumber)).length, 0)

  // Exercise the same receipt check the Vue checkout uses, with real mined receipts.
  const deployment = { tokenAddress: token.target, processorAddress: processor.target }
  const payment = { kind: 'pay', hash: paid.hash, owner: customer.address, id: a, amount: amount.toString() }
  assert.equal(matchingReceipt(deployment, payment, paid), true)
  assert.equal(matchingReceipt(deployment, { ...payment, id: b }, paid), false, 'A receipt for A does not prove B was paid')
  assert.equal(matchingReceipt(deployment, { ...payment, hash: approved.hash }, approved), false, 'Approval alone is not payment')

  const gasUsed = { createRequest: String(created.gasUsed), approve: String(approved.gasUsed), pay: String(paid.gasUsed) }
  t.diagnostic(`Gas units for one local 1.5 DEMO order: ${JSON.stringify(gasUsed)}`)
  if (process.env.CHECKOUT_GAS_REPORT) await writeFile(process.env.CHECKOUT_GAS_REPORT, JSON.stringify({
    chainId: 31337, amountDEMO: '1.5', gasUsed, note: 'One sample per operation. Gas units are not a price or elapsed time.'
  }, null, 2) + '\n')
})

test('FR4/NFR2: a second payer cannot change a paid order, even with funds and allowance', async () => {
  const { token, processor } = await fixture()
  const order = id('already-paid'), amount = units('2')
  await mine(token.connect(customer).transfer(otherCustomer.address, amount))
  await mine(processor.createRequest(order, amount))
  await mine(token.connect(customer).approve(processor.target, amount))
  await mine(token.connect(otherCustomer).approve(processor.target, amount))
  await mine(processor.connect(customer).pay(order))
  const previous = await snapshot(token, processor, order)
  await expectMinedRejection(processor, otherCustomer, 'pay', [order])
  assert.deepEqual(await snapshot(token, processor, order), previous)
  assert.equal((await processor.queryFilter(processor.filters.PaymentRecorded(order))).length, 1)
})

test('NFR2: missing or insufficient allowance leaves the request and balances unchanged', async () => {
  const { token, processor } = await fixture()
  const order = id('allowance'), amount = units('2')
  await mine(processor.createRequest(order, amount))
  for (const allowance of [0n, units('1')]) {
    if (allowance) await mine(token.connect(customer).approve(processor.target, allowance))
    const previous = await snapshot(token, processor, order)
    await expectMinedRejection(processor, customer, 'pay', [order])
    assert.deepEqual(await snapshot(token, processor, order), previous)
  }
})

test('NFR2: if the payer lacks DEMO, even an existing approval is unchanged by the failed payment', async () => {
  const { token, processor } = await fixture()
  const order = id('balance'), amount = units('21')
  await mine(processor.createRequest(order, amount))
  await mine(token.connect(customer).approve(processor.target, amount))
  const previous = await snapshot(token, processor, order)
  await expectMinedRejection(processor, customer, 'pay', [order])
  assert.deepEqual(await snapshot(token, processor, order), previous)
})

test('FR4: the merchant cannot self-pay, and a customer cannot pay an unknown order', async () => {
  const { token, processor } = await fixture()
  const order = id('merchant'), unknown = id('absent'), amount = units('2')
  await mine(processor.createRequest(order, amount))
  await mine(token.connect(customer).transfer(merchant.address, amount))
  await mine(token.connect(merchant).approve(processor.target, amount))
  await mine(token.connect(customer).approve(processor.target, amount))
  for (const [signer, key] of [[merchant, order], [customer, unknown]]) {
    const previous = await snapshot(token, processor, key)
    await expectMinedRejection(processor, signer, 'pay', [key])
    assert.deepEqual(await snapshot(token, processor, key), previous)
  }
})

test('Refund lifecycle: approval keeps Paid and balances intact; refund returns 1.5 DEMO to payer and keeps processor at 0', async t => {
  const { token, processor } = await fixture()
  const order = id('refund-full'), amount = units('1.5')

  const created = await mine(processor.createRequest(order, amount))
  const customerApproved = await mine(token.connect(customer).approve(processor.target, amount))
  const paid = await mine(processor.connect(customer).pay(order))
  assert.equal(await token.balanceOf(customer.address), units('18.5'))
  assert.equal(await token.balanceOf(merchant.address), amount)
  assert.equal(await token.balanceOf(processor.target), 0n)

  const merchantApproved = await mine(token.connect(merchant).approve(processor.target, amount))
  assert.equal(await token.allowance(merchant.address, processor.target), amount)
  assert.equal(await token.balanceOf(customer.address), units('18.5'))
  assert.equal(await token.balanceOf(merchant.address), amount)
  assert.equal(await token.balanceOf(processor.target), 0n)
  assert.deepEqual(await record(processor, order), [amount, customer.address, PAID])

  const refunded = await mine(processor.connect(merchant).refund(order))
  assert.equal(await token.balanceOf(customer.address), units('20'))
  assert.equal(await token.balanceOf(merchant.address), 0n)
  assert.equal(await token.balanceOf(processor.target), 0n)
  assert.equal(await token.allowance(merchant.address, processor.target), 0n)
  assert.deepEqual(await record(processor, order), [amount, customer.address, REFUNDED])

  const gasUsed = {
    createRequest: String(created.gasUsed),
    approve: String(customerApproved.gasUsed),
    pay: String(paid.gasUsed),
    refundApprove: String(merchantApproved.gasUsed),
    refund: String(refunded.gasUsed),
  }
  t.diagnostic(`Gas units for full 1.5 DEMO pay + refund cycle: ${JSON.stringify(gasUsed)}`)
  if (process.env.CHECKOUT_GAS_REPORT) await writeFile(process.env.CHECKOUT_GAS_REPORT, JSON.stringify({
    chainId: 31337, amountDEMO: '1.5', gasUsed, note: 'One sample per operation. Gas units are not a price or elapsed time.'
  }, null, 2) + '\n')
})

test('Refund payer: refund returns tokens to the actual payer, not the initial deployment customer', async () => {
  const { token, processor } = await fixture()
  const order = id('other-payer-refund'), amount = units('1.5')

  await mine(token.connect(customer).transfer(otherCustomer.address, units('5')))
  assert.equal(await token.balanceOf(customer.address), units('15'))
  assert.equal(await token.balanceOf(otherCustomer.address), units('5'))

  await mine(processor.createRequest(order, amount))
  await mine(token.connect(otherCustomer).approve(processor.target, amount))
  await mine(processor.connect(otherCustomer).pay(order))
  assert.equal(await token.balanceOf(otherCustomer.address), units('3.5'))
  assert.equal(await token.balanceOf(merchant.address), amount)

  await mine(token.connect(merchant).approve(processor.target, amount))
  await mine(processor.connect(merchant).refund(order))

  assert.equal(await token.balanceOf(otherCustomer.address), units('5'))
  assert.equal(await token.balanceOf(customer.address), units('15'), 'Initial customer must receive nothing')
  assert.equal(await token.balanceOf(merchant.address), 0n)
  assert.deepEqual(await record(processor, order), [amount, otherCustomer.address, REFUNDED])
})

test('Refund permissions and order state: non-merchant, unknown, Open, and Refunded orders are rejected; Refunded cannot be paid or recreated', async () => {
  const { token, processor } = await fixture()
  const openOrder = id('still-open'), paidOrder = id('to-refund'), unknownOrder = id('never-created')
  const amount = units('1.5')

  await mine(processor.createRequest(openOrder, amount))
  await mine(processor.createRequest(paidOrder, amount))
  await mine(token.connect(customer).approve(processor.target, units('3')))
  await mine(processor.connect(customer).pay(paidOrder))
  await mine(token.connect(merchant).approve(processor.target, units('3')))

  // Non-merchant cannot refund a Paid order
  const beforePaid = await snapshot(token, processor, paidOrder)
  await expectMinedRejection(processor, customer, 'refund', [paidOrder])
  await expectMinedRejection(processor, otherCustomer, 'refund', [paidOrder])
  assert.deepEqual(await snapshot(token, processor, paidOrder), beforePaid)

  // Unknown and Open orders cannot be refunded
  for (const key of [unknownOrder, openOrder]) {
    const before = await snapshot(token, processor, key)
    await expectMinedRejection(processor, merchant, 'refund', [key])
    assert.deepEqual(await snapshot(token, processor, key), before)
  }

  // Refund once succeeds, then cannot be refunded again, paid again, or recreated
  await mine(processor.connect(merchant).refund(paidOrder))
  const afterRefund = await snapshot(token, processor, paidOrder)
  await expectMinedRejection(processor, merchant, 'refund', [paidOrder])
  await expectMinedRejection(processor, customer, 'pay', [paidOrder])
  await expectMinedRejection(processor, merchant, 'createRequest', [paidOrder, amount])
  assert.deepEqual(await snapshot(token, processor, paidOrder), afterRefund)
})

test('Failed refund: insufficient merchant allowance or balance leaves order Paid, balances and prior allowance unchanged', async () => {
  const { token, processor } = await fixture()
  const order = id('failed-refund'), amount = units('1.5')

  await mine(processor.createRequest(order, amount))
  await mine(token.connect(customer).approve(processor.target, amount))
  await mine(processor.connect(customer).pay(order))

  // Case A: zero and partial merchant allowance
  for (const allowance of [0n, units('1')]) {
    if (allowance) await mine(token.connect(merchant).approve(processor.target, allowance))
    const previous = await snapshot(token, processor, order)
    await expectMinedRejection(processor, merchant, 'refund', [order])
    assert.deepEqual(await snapshot(token, processor, order), previous)
  }

  // Case B: sufficient allowance, but merchant spends proceeds before refunding
  await mine(token.connect(merchant).approve(processor.target, amount))
  await mine(token.connect(merchant).transfer(otherCustomer.address, units('1')))
  assert.equal(await token.balanceOf(merchant.address), units('0.5'))
  const beforeInsufficientBalance = await snapshot(token, processor, order)
  await expectMinedRejection(processor, merchant, 'refund', [order])
  assert.deepEqual(await snapshot(token, processor, order), beforeInsufficientBalance)
})

test('Refund evidence: distinct payment and refund hashes, matching events, and strict receipt checks', async () => {
  const { token, processor } = await fixture()
  const a = id('evidence-A'), b = id('evidence-B'), amount = units('1.5')

  await mine(processor.createRequest(a, amount))
  await mine(processor.createRequest(b, amount))
  await mine(token.connect(customer).approve(processor.target, units('3')))
  const paidA = await mine(processor.connect(customer).pay(a))
  await mine(processor.connect(customer).pay(b))
  const merchantApproved = await mine(token.connect(merchant).approve(processor.target, amount))
  const refundedA = await mine(processor.connect(merchant).refund(a))

  assert.notEqual(paidA.hash, refundedA.hash)

  const paymentEvents = await processor.queryFilter(processor.filters.PaymentRecorded(a), 0, refundedA.blockNumber)
  const refundEvents = await processor.queryFilter(processor.filters.RefundRecorded(a), 0, refundedA.blockNumber)
  assert.equal(paymentEvents.length, 1)
  assert.equal(refundEvents.length, 1)
  assert.equal(paymentEvents[0].transactionHash, paidA.hash)
  assert.equal(refundEvents[0].transactionHash, refundedA.hash)
  assert.deepEqual(Array.from(refundEvents[0].args), [a, customer.address, amount])
  assert.equal((await processor.queryFilter(processor.filters.RefundRecorded(b), 0, refundedA.blockNumber)).length, 0)

  const deployment = { tokenAddress: token.target, processorAddress: processor.target, merchantAddress: merchant.address }
  const refundAction = {
    kind: 'refund',
    hash: refundedA.hash,
    owner: merchant.address,
    id: a,
    payer: customer.address,
    amount: amount.toString(),
  }

  assert.equal(matchingReceipt(deployment, refundAction, refundedA), true)
  assert.equal(matchingReceipt(deployment, { ...refundAction, id: b }, refundedA), false, 'Refund for A must not verify B')
  assert.equal(matchingReceipt(deployment, { ...refundAction, payer: otherCustomer.address }, refundedA), false, 'Wrong payer must not verify')
  assert.equal(matchingReceipt(deployment, { ...refundAction, hash: merchantApproved.hash }, merchantApproved), false, 'Approval must not verify refund')
  assert.equal(matchingReceipt(deployment, { ...refundAction, hash: paidA.hash }, paidA), false, 'Payment must not verify refund')
  assert.equal(matchingReceipt(deployment, { kind: 'pay', hash: refundedA.hash, owner: customer.address, id: a, amount: amount.toString() }, refundedA), false, 'Refund must not verify payment')
  assert.equal(matchingReceipt(deployment, { ...refundAction, amount: '' }, refundedA), false, 'Incomplete amount must not verify')
  assert.equal(matchingReceipt(deployment, { ...refundAction, payer: '' }, refundedA), false, 'Incomplete payer must not verify')
})

test('Existing allowance: merchant with sufficient allowance can refund without a second approval', async () => {
  const { token, processor } = await fixture()
  const a = id('reuse-allow-A'), b = id('reuse-allow-B'), amount = units('1.5')

  await mine(processor.createRequest(a, amount))
  await mine(processor.createRequest(b, amount))
  await mine(token.connect(customer).approve(processor.target, units('3')))
  await mine(processor.connect(customer).pay(a))
  await mine(processor.connect(customer).pay(b))

  await mine(token.connect(merchant).approve(processor.target, units('3')))
  await mine(processor.connect(merchant).refund(a))
  assert.equal(await token.allowance(merchant.address, processor.target), amount)
  assert.deepEqual(await record(processor, a), [amount, customer.address, REFUNDED])

  // Refund second order directly without another approval
  await mine(processor.connect(merchant).refund(b))
  assert.equal(await token.allowance(merchant.address, processor.target), 0n)
  assert.deepEqual(await record(processor, b), [amount, customer.address, REFUNDED])
  assert.equal(await token.balanceOf(customer.address), units('20'))
  assert.equal(await token.balanceOf(merchant.address), 0n)
})

test('A saved customer payment still verifies after a full store-credit refund', async () => {
  const token = await deploy(tokenArtifact, merchant.address, units('20'))
  const processor = await deploy(paymentArtifact, token.target, merchant.address)
  const order = id('delayed-receipt'), amount = units('1.5')
  await mine(token.transfer(customer.address, units('5')))
  await mine(processor.createRequest(order, amount))
  await mine(token.connect(customer).approve(processor.target, amount))
  const receipt = await mine(processor.connect(customer).pay(order))
  const deployment = { processor, processorAddress: processor.target, merchantAddress: merchant.address }
  const action = { kind: 'pay', owner: customer.address, hash: receipt.hash, id: order, amount: String(amount) }
  assert.equal(await verifySubmission(deployment, action, receipt), 'verified')
  assert.equal(await token.balanceOf(customer.address), units('3.5'))
  await mine(token.approve(processor.target, amount))
  await mine(processor.refund(order))
  assert.equal(await verifySubmission(deployment, action, receipt), 'verified')
  assert.equal(await verifySubmission(deployment, { ...action, id: id('another-order') }, receipt), 'mismatch')
  assert.equal(await verifySubmission(deployment, { ...action, amount: '1' }, receipt), 'mismatch')
  assert.equal(await verifySubmission(deployment, { ...action, owner: otherCustomer.address }, receipt), 'mismatch')
  assert.equal(await token.balanceOf(customer.address), units('5'))
  assert.equal(await token.balanceOf(merchant.address), units('15'))
})
