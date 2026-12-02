import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { ContractFactory, JsonRpcProvider, id, parseUnits } from 'ethers'
import { effectScope, ref, shallowRef } from 'vue'
import { CHAIN_ID, ORDER_STATUS } from '../web/src/chain.js'
import { useOrder } from '../web/src/composables/useOrder.js'
import { usePayments } from '../web/src/composables/usePayments.js'

const rpc = new URL(process.env.CHECKOUT_RPC_URL || 'http://127.0.0.1:8545')
if (!['localhost', '127.0.0.1', '[::1]'].includes(rpc.hostname)) throw Error('Local test node required')
const provider = new JsonRpcProvider(rpc.href, undefined, { cacheTimeout: -1, pollingInterval: 50 })
const units = value => parseUnits(value, 18)

let merchant, customer, otherCustomer, tokenArtifact, paymentArtifact

function installBrowserShims() {
  const store = new Map()
  let activeAccount = ''
  let activeChainHex = '0x7a69'
  let rejectNextTx = false

  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
    clear: () => store.clear(),
  }

  globalThis.document = {
    visibilityState: 'visible',
    querySelector: () => null,
  }

  globalThis.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 5)

  globalThis.window = {
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    ethereum: {
      async request({ method, params = [] }) {
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') {
          return activeAccount ? [activeAccount] : []
        }
        if (method === 'eth_chainId') return activeChainHex
        if (method === 'eth_sendTransaction' && rejectNextTx) {
          rejectNextTx = false
          const err = new Error('User rejected the request.')
          err.code = 4001
          throw err
        }
        return provider.send(method, params)
      },
    },
  }

  return {
    store,
    setAccount: addr => { activeAccount = addr },
    setChainId: num => { activeChainHex = '0x' + num.toString(16) },
    rejectNext: () => { rejectNextTx = true },
  }
}

async function artifact(name) {
  const path = new URL(`../artifacts/contracts/${name}.sol/${name}.json`, import.meta.url)
  return JSON.parse(await readFile(path, 'utf8'))
}

async function setupDeployment() {
  const tf = new ContractFactory(tokenArtifact.abi, tokenArtifact.bytecode, merchant)
  const token = await tf.deploy(customer.address, units('20'))
  await token.waitForDeployment()

  const pf = new ContractFactory(paymentArtifact.abi, paymentArtifact.bytecode, merchant)
  const processor = await pf.deploy(token.target, merchant.address)
  const deployReceipt = await processor.deploymentTransaction().wait()
  const block = await provider.getBlock(deployReceipt.blockNumber)

  return {
    rpc: provider,
    processor,
    token,
    merchantAddress: merchant.address,
    processorAddress: processor.target,
    tokenAddress: token.target,
    deploymentBlock: deployReceipt.blockNumber,
    deploymentHash: block.hash,
    decimals: 18,
    key: `demo.checkout/${processor.target}/${block.hash}`,
  }
}

before(async () => {
  ;[merchant, customer, otherCustomer] = await Promise.all([0, 1, 2].map(i => provider.getSigner(i)))
  tokenArtifact = await artifact('DemoToken')
  paymentArtifact = await artifact('PaymentProcessor')
})

after(() => provider.destroy())

test('Frontend composables: create, pay, approve refund, refund, reload reconstruction, and history', async () => {
  const env = installBrowserShims()
  const d = await setupDeployment()

  const deploymentRef = shallowRef(d)
  const accountRef = ref(merchant.address)
  const isLocalRef = ref(true)
  env.setAccount(merchant.address)

  let visiblePaidStatus = false
  globalThis.document.querySelector = selector => {
    if (selector !== '[data-order-status]') return null
    return {
      dataset: { orderId: id('COURSE-001') },
      textContent: visiblePaidStatus ? 'Paid' : 'Open',
      getClientRects: () => [{}],
    }
  }

  const scope = effectScope()
  const { orderManager, payments } = scope.run(() => {
    const orderManager = useOrder(deploymentRef, accountRef, isLocalRef)
    const payments = usePayments(deploymentRef, accountRef, isLocalRef, {
      refreshOrder: async () => {
        await orderManager.refresh()
        visiblePaidStatus = orderManager.order.value?.status === ORDER_STATUS.PAID
      },
      isOrderSelected: orderId => orderManager.selected.value?.id === orderId,
      isOrderVisibleAsPaid: orderId =>
        orderManager.selected.value?.id === orderId &&
        orderManager.order.value?.status === ORDER_STATUS.PAID &&
        visiblePaidStatus,
    })
    return { orderManager, payments }
  })

  payments.initStorage()

  // 1. Merchant creates COURSE-001 for 1.5 DEMO
  await payments.createOrderRequest('COURSE-001', '1.5')
  await payments.checkPending()
  await orderManager.lookup('COURSE-001')
  assert.equal(orderManager.order.value.status, ORDER_STATUS.OPEN)

  // 2. Customer approves and pays with live NFR3 observation
  accountRef.value = customer.address
  env.setAccount(customer.address)
  await orderManager.refresh()
  assert.equal(orderManager.requiresApproval.value, true)

  await payments.approveSpending(
    { ...orderManager.order.value, label: 'COURSE-001' },
    orderManager.balance.value,
    orderManager.allowance.value
  )
  await payments.checkPending()
  assert.equal(orderManager.order.value.status, ORDER_STATUS.OPEN)
  assert.equal(orderManager.requiresApproval.value, false)

  await payments.payOrder(
    { ...orderManager.order.value, label: 'COURSE-001' },
    orderManager.balance.value,
    orderManager.allowance.value
  )
  await payments.checkPending()
  assert.equal(orderManager.order.value.status, ORDER_STATUS.PAID)
  const payPaymentHash = orderManager.order.value.paymentHash
  assert.ok(payPaymentHash)
  const payMeasurement = payments.measurements.value.find(m => m.hash === payPaymentHash)
  assert.equal(typeof payMeasurement.ms, 'number')
  assert.ok(payMeasurement.ms >= 0)

  // 3. Merchant approves refund spending -> order stays Paid -> merchant refunds
  accountRef.value = merchant.address
  env.setAccount(merchant.address)
  await orderManager.refresh()
  assert.equal(orderManager.requiresApproval.value, true)

  await assert.rejects(
    () => payments.refundOrder({ ...orderManager.order.value, label: 'COURSE-001' }, orderManager.balance.value, orderManager.allowance.value),
    /Approve refund spending/
  )

  await payments.approveRefundSpending(
    { ...orderManager.order.value, label: 'COURSE-001' },
    orderManager.balance.value,
    orderManager.allowance.value
  )
  await payments.checkPending()
  assert.equal(orderManager.order.value.status, ORDER_STATUS.PAID)
  assert.equal(orderManager.requiresApproval.value, false)

  await payments.refundOrder(
    { ...orderManager.order.value, label: 'COURSE-001' },
    orderManager.balance.value,
    orderManager.allowance.value
  )
  await payments.checkPending()
  assert.equal(orderManager.order.value.status, ORDER_STATUS.REFUNDED)
  const refundHash = orderManager.order.value.refundHash
  assert.ok(refundHash)
  assert.notEqual(refundHash, payPaymentHash)
  assert.match(payments.feedbackMessage.value, /Refund confirmed/)

  // 4. Reload / fresh composable lookup reconstructs Paid+Refunded history & both hashes from chain
  const reloadScope = effectScope()
  const reloaded = reloadScope.run(() => {
    const om = useOrder(shallowRef(d), ref(customer.address), ref(true))
    const pm = usePayments(shallowRef(d), ref(merchant.address), ref(true), {})
    return { om, pm }
  })
  await reloaded.om.lookup('COURSE-001')
  assert.equal(reloaded.om.order.value.status, ORDER_STATUS.REFUNDED)
  assert.equal(reloaded.om.order.value.payer, customer.address)
  assert.equal(reloaded.om.order.value.paymentHash, payPaymentHash)
  assert.equal(reloaded.om.order.value.refundHash, refundHash)

  await reloaded.pm.fetchHistory()
  assert.equal(reloaded.pm.paymentHistory.value.length, 1)
  assert.equal(reloaded.pm.paymentHistory.value[0].paymentHash, payPaymentHash)
  assert.equal(reloaded.pm.paymentHistory.value[0].refundHash, refundHash)
  assert.equal(reloaded.pm.paymentHistory.value[0].refunded, true)

  reloadScope.stop()
  scope.stop()
})

test('Frontend composables: incomplete saved data, wrong receipt, declined prompt, network switch, and NFR3 guards', async () => {
  const env = installBrowserShims()
  const d = await setupDeployment()
  const orderLabel = 'GUARD-001'
  const orderKey = id(orderLabel)
  const amount = units('1.5')

  await (await d.processor.createRequest(orderKey, amount)).wait()
  await (await d.token.connect(customer).approve(d.processorAddress, amount)).wait()
  const paidReceipt = await (await d.processor.connect(customer).pay(orderKey)).wait()

  // Case 1: Incomplete saved pending approve (missing amount) stays unverified
  globalThis.localStorage.setItem(
    `${d.key}/pending/${customer.address.toLowerCase()}`,
    JSON.stringify({ kind: 'approve', label: orderLabel, id: orderKey, owner: customer.address, hash: paidReceipt.hash })
  )

  const scope = effectScope()
  const accountRef = ref(customer.address)
  const isLocalRef = ref(true)
  env.setAccount(customer.address)

  const orderManager = scope.run(() => useOrder(shallowRef(d), accountRef, isLocalRef))
  const payments = scope.run(() => usePayments(shallowRef(d), accountRef, isLocalRef, {
    refreshOrder: () => orderManager.refresh(),
    isOrderSelected: k => orderManager.selected.value?.id === k,
    isOrderVisibleAsPaid: k => orderManager.selected.value?.id === k && orderManager.order.value?.status === ORDER_STATUS.PAID,
  }))

  payments.initStorage()
  await payments.checkPending()
  assert.equal(payments.feedbackType.value, 'neutral')
  assert.match(payments.feedbackMessage.value, /unverified/i)
  assert.equal(payments.measurements.value.length, 0)

  // Case 2: Declined wallet prompt leaves no pending transaction
  await orderManager.lookup(orderLabel)
  accountRef.value = merchant.address
  env.setAccount(merchant.address)
  await orderManager.refresh()
  env.rejectNext()
  await payments.approveRefundSpending(
    { ...orderManager.order.value, label: orderLabel },
    orderManager.balance.value,
    orderManager.allowance.value
  )
  assert.equal(payments.pendingTx.value, null)
  assert.match(payments.feedbackMessage.value, /Rejected in the wallet/)

  // Case 3: Network switch pauses pending check until chain returns to 31337
  const approveTx = await d.token.connect(merchant).approve(d.processorAddress, amount)
  const approveReceipt = await approveTx.wait()
  isLocalRef.value = false
  globalThis.localStorage.setItem(
    `${d.key}/pending/${merchant.address.toLowerCase()}`,
    JSON.stringify({ kind: 'approve', label: orderLabel, id: orderKey, amount: amount.toString(), owner: merchant.address, hash: approveReceipt.hash })
  )
  payments.initStorage()
  await payments.checkPending()
  assert.ok(payments.pendingTx.value, 'Pending tx must wait while on wrong network')
  isLocalRef.value = true
  await payments.checkPending()
  assert.equal(payments.pendingTx.value, null)

  // Case 3b: Account switch isolates pending tx and restores it when switching back
  globalThis.localStorage.setItem(
    `${d.key}/pending/${merchant.address.toLowerCase()}`,
    JSON.stringify({ kind: 'approve', label: orderLabel, id: orderKey, amount: amount.toString(), owner: merchant.address, hash: approveReceipt.hash })
  )
  isLocalRef.value = false
  payments.initStorage()
  assert.ok(payments.pendingTx.value)
  accountRef.value = customer.address
  env.setAccount(customer.address)
  await Promise.resolve()
  assert.equal(payments.pendingTx.value, null, 'Customer must not see merchant pending tx')
  accountRef.value = merchant.address
  env.setAccount(merchant.address)
  isLocalRef.value = true
  await Promise.resolve()
  await payments.checkPending()
  assert.equal(payments.pendingTx.value, null)

  // Case 4: Live payment in hidden tab must NOT record a passing NFR3 timing
  const hiddenLabel = 'HIDDEN-002'
  const hiddenKey = id(hiddenLabel)
  await (await d.processor.createRequest(hiddenKey, amount)).wait()
  await (await d.token.connect(customer).approve(d.processorAddress, amount)).wait()
  accountRef.value = customer.address
  env.setAccount(customer.address)
  await orderManager.lookup(hiddenLabel)
  globalThis.document.visibilityState = 'hidden'

  await payments.payOrder(
    { ...orderManager.order.value, label: hiddenLabel },
    orderManager.balance.value,
    orderManager.allowance.value
  )
  await payments.checkPending()
  const hiddenRecord = payments.measurements.value.find(m => m.label === hiddenLabel)
  assert.ok(hiddenRecord)
  assert.equal(hiddenRecord.ms, null, 'Hidden tab must not record a passing render time')

  // Case 4b: Live payment when user switches selected order before check finishes must NOT record NFR3 timing
  const switchedLabel = 'SWITCHED-003'
  const switchedKey = id(switchedLabel)
  await (await d.processor.createRequest(switchedKey, amount)).wait()
  await (await d.token.connect(customer).approve(d.processorAddress, amount)).wait()
  accountRef.value = customer.address
  env.setAccount(customer.address)
  globalThis.document.visibilityState = 'visible'
  await orderManager.lookup(switchedLabel)
  await orderManager.lookup(hiddenLabel) // selected order is now HIDDEN-002, not SWITCHED-003
  await payments.payOrder(
    { id: switchedKey, label: switchedLabel, status: ORDER_STATUS.OPEN, amount },
    orderManager.balance.value,
    amount
  )
  await payments.checkPending()
  const switchedRecord = payments.measurements.value.find(m => m.label === switchedLabel)
  assert.ok(switchedRecord)
  assert.equal(switchedRecord.ms, null, 'Changed order must not record a passing render time')

  // Case 5: Incomplete saved refund with valid RefundRecorded log establishes from chain without recording timing
  globalThis.document.visibilityState = 'visible'
  const refundReceipt = await (await d.processor.connect(merchant).refund(orderKey)).wait()
  globalThis.localStorage.setItem(
    `${d.key}/pending/${merchant.address.toLowerCase()}`,
    JSON.stringify({ kind: 'refund', label: orderLabel, id: orderKey, owner: merchant.address, hash: refundReceipt.hash })
  )
  accountRef.value = merchant.address
  env.setAccount(merchant.address)
  await Promise.resolve()
  await payments.checkPending()
  assert.match(payments.feedbackMessage.value, /Established from chain/)

  // Case 5b: Payment receipt submitted as refund pending tx is rejected by usePayments
  globalThis.localStorage.setItem(
    `${d.key}/pending/${merchant.address.toLowerCase()}`,
    JSON.stringify({ kind: 'refund', label: orderLabel, id: orderKey, amount: amount.toString(), owner: merchant.address, payer: customer.address, hash: paidReceipt.hash })
  )
  payments.initStorage()
  await payments.checkPending()
  assert.equal(payments.feedbackType.value, 'error')
  assert.match(payments.feedbackMessage.value, /does not match this order or action/)

  // Case 6: Non-merchant cannot refund via composable validation
  accountRef.value = otherCustomer.address
  env.setAccount(otherCustomer.address)
  await assert.rejects(
    () => payments.refundOrder({ id: hiddenKey, label: hiddenLabel, status: ORDER_STATUS.PAID, amount, payer: customer.address }, units('10'), units('10')),
    /Only the merchant/
  )

  scope.stop()
})
