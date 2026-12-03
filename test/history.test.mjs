import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ref, shallowRef } from 'vue'
import { ORDER_STATUS, orderId } from '../web/src/chain.js'
import { useOrder } from '../web/src/composables/useOrder.js'
import { usePayments } from "../web/src/composables/usePayments.js"
import { recentEvents } from '../web/src/services/eventHistory.js'

test('Log pages include both boundary blocks, stop at deployment and return newest events first', async () => {
  const ranges = []
  const processor = { async queryFilter(filter, start, end) {
    ranges.push([start, end])
    return [75, 76, 1075, 1076, 2075].filter(block => block >= start && block <= end)
  } }
  assert.deepEqual(await recentEvents(processor, null, 75, 2075, 3), [2075, 1076, 1075])
  assert.deepEqual(ranges, [[1076, 2075], [76, 1075]])
  ranges.length = 0
  assert.deepEqual(await recentEvents(processor, null, 75, 2075, 10), [2075, 1076, 1075, 76, 75])
  assert.deepEqual(ranges, [[1076, 2075], [76, 1075], [75, 75]])
})

function orderReader(queryFilter) {
  const processor = {
    getRequest: async () => ({ status: BigInt(ORDER_STATUS.REFUNDED), amount: 15n, payer: 'buyer' }),
    filters: { PaymentRecorded: id => ({ id, type: 'pay' }), RefundRecorded: id => ({ id, type: 'refund' }) },
    queryFilter,
  }
  const token = { balanceOf: async () => 50n, allowance: async () => 0n }
  return useOrder(shallowRef({ processor, token, deploymentBlock: 0, rpc: { getBlockNumber: async () => 5 } }),
    ref('buyer'), ref(true))
}

test('Refunded status, balance and payment hash survive unavailable refund history and a retry recovers it', async () => {
  let offline = true
  const view = orderReader(async ({ type }) => {
    if (type === 'refund' && offline) throw Error('RPC unavailable')
    return [{ transactionHash: type }]
  })
  await view.lookup('A')
  assert.equal(view.order.value.status, ORDER_STATUS.REFUNDED)
  assert.equal(view.order.value.paymentHash, 'pay')
  assert.equal(view.order.value.refundHash, '')
  assert.equal(view.balance.value, 50n)
  assert.match(view.lookupError.value, /retry/)
  offline = false
  await view.refresh()
  assert.equal(view.order.value.refundHash, 'refund')
  assert.equal(view.lookupError.value, '')
})

test('An earlier slow history response cannot overwrite a newly selected order', async () => {
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  const view = orderReader(async ({ id, type }) => {
    if (id === orderId('A')) {
      started.resolve()
      await release.promise
    }
    return [{ transactionHash: id + type }]
  })
  const first = view.lookup('A')
  await started.promise
  assert.equal(view.order.value.status, ORDER_STATUS.REFUNDED)
  await view.lookup('B')
  release.resolve()
  await first
  assert.equal(view.order.value.id, orderId('B'))
  assert.equal(view.order.value.paymentHash, orderId('B') + 'pay')
})

test('Merchant history keeps the latest ten payments and attaches the refund to its original row', async () => {
  const payments = Array.from({ length: 12 }, (_, i) => ({
    blockNumber: i * 200, transactionHash: 'payment-' + i,
    args: { id: orderId('order-' + i), amount: 15n, payer: 'buyer' },
  }))
  const refunds = [1, 4].map(i => ({
    blockNumber: 2300, transactionHash: 'refund-' + i, args: { id: payments[i].args.id },
  }))
  const processor = {
    filters: { PaymentRecorded: () => null, RefundRecorded: ids => ids },
    async queryFilter(ids, from, to) {
      assert.ok(to - from < 1000)
      const logs = ids ? refunds.filter(log => ids.includes(log.args.id)) : payments
      return logs.filter(log => log.blockNumber >= from && log.blockNumber <= to)
    },
  }
  const service = usePayments(shallowRef({ processor, deploymentBlock: 0,
    rpc: { getBlockNumber: async () => 2400 } }), ref('merchant'), ref(true))
  await service.fetchHistory()
  assert.equal(service.historyError.value, '')
  const rows = service.paymentHistory.value
  assert.deepEqual(rows.map(row => row.paymentHash), payments.slice(2).reverse().map(log => log.transactionHash))
  assert.deepEqual(rows.filter(row => row.refunded).map(row => [row.paymentHash, row.refundHash]),
    [['payment-4', 'refund-4']])
})
