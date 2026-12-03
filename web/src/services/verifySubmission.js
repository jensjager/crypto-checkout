import { isCompleteSubmission, matchingReceipt, orderId, ORDER_STATUS, same } from "../chain.js";

// Older saved submissions may lack the amount or payer. Recover only when the
// processor event and current order independently identify the action.
async function recoverFromChain(deployment, tx, receipt) {
  if (receipt.status !== 1 || !tx?.kind || tx.kind === "approve") return false;
  if (!same(receipt.to, deployment.processorAddress)) return false;

  let txId = tx.id;
  if (!txId && tx.label) {
    try {
      txId = orderId(tx.label);
    } catch {
      return false;
    }
  }
  if (!txId) return false;

  const onChainOrder = await deployment.processor.getRequest(txId);
  const status = Number(onChainOrder.status);

  return receipt.logs.some((log) => {
    if (!same(log.address, deployment.processorAddress)) return false;
    let event;
    try {
      event = deployment.processor.interface.parseLog(log);
    } catch {
      return false;
    }
    if (!event || event.args.id !== txId) return false;

    if (tx.kind === "create") {
      return (
        event.name === "RequestCreated" &&
        status >= ORDER_STATUS.OPEN &&
        same(receipt.from, deployment.merchantAddress)
      );
    }
    if (tx.kind === "pay") {
      return (
        event.name === "PaymentRecorded" &&
        status >= ORDER_STATUS.PAID &&
        same(receipt.from, event.args.payer) &&
        same(onChainOrder.payer, event.args.payer)
      );
    }
    if (tx.kind === "refund") {
      return (
        event.name === "RefundRecorded" &&
        status === ORDER_STATUS.REFUNDED &&
        same(receipt.from, deployment.merchantAddress) &&
        same(onChainOrder.payer, event.args.payer)
      );
    }
    return false;
  });
}

export async function verifySubmission(deployment, tx, receipt) {
  if (receipt.status === 0) return "reverted";
  if (!isCompleteSubmission(tx)) {
    const recovered = await recoverFromChain(deployment, tx, receipt);
    return recovered ? "recovered" : "incomplete";
  }
  if (!matchingReceipt(deployment, tx, receipt)) return "mismatch";
  if (tx.kind !== "pay" && tx.kind !== "refund") return "verified";

  const order = await deployment.processor.getRequest(tx.id);
  const isRefund = tx.kind === "refund";
  const status = Number(order.status);
  // A later refund preserves the original payment and its payer.
  const validStatus = status === ORDER_STATUS.REFUNDED || (!isRefund && status === ORDER_STATUS.PAID);
  const expectedPayer = isRefund ? tx.payer : tx.owner;
  if (
    !validStatus ||
    !same(order.payer, expectedPayer) ||
    order.amount !== BigInt(tx.amount)
  ) {
    return "mismatch";
  }
  return "verified";
}
