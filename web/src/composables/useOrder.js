import { ref, computed } from "vue";
import { ORDER_STATUS, orderId } from "../chain.js";

import { recentEvents } from "../services/eventHistory.js";

export function useOrder(deploymentRef, accountRef, isLocalChainRef) {
  const selected = ref(null);
  const order = ref(null);
  const balance = ref(null);
  const allowance = ref(null);
  const lookupError = ref("");

  let querySequence = 0;

  const isCurrentOrderOpen = computed(() => order.value?.status === ORDER_STATUS.OPEN);
  const isCurrentOrderPaid = computed(() => order.value?.status === ORDER_STATUS.PAID);

  const hasSufficientBalance = computed(() =>
    Boolean(
      balance.value !== null &&
      order.value &&
      balance.value >= order.value.amount
    )
  );

  const requiresApproval = computed(() =>
    Boolean(
      (isCurrentOrderOpen.value || isCurrentOrderPaid.value) &&
      allowance.value !== null &&
      allowance.value < order.value.amount
    )
  );

  async function refresh() {
    const d = deploymentRef.value;
    const sel = selected.value;
    const currentAccount = accountRef.value;
    const seq = ++querySequence;

    if (!d) return;

    const canQueryWallet = Boolean(currentAccount && isLocalChainRef.value);

    try {
      const [orderData, tokenBalance, tokenAllowance] = await Promise.all([
        sel ? d.processor.getRequest(sel.id) : null,
        canQueryWallet ? d.token.balanceOf(currentAccount) : null,
        canQueryWallet ? d.token.allowance(currentAccount, d.processorAddress) : null,
      ]);

      if (seq !== querySequence) return;

      balance.value = tokenBalance;
      allowance.value = tokenAllowance;

      lookupError.value = "";
      order.value = orderData ? {
        id: sel.id,
        amount: orderData.amount,
        payer: orderData.payer,
        status: Number(orderData.status),
        paymentHash: "",
        refundHash: "",
      } : null;
    } catch (err) {
      if (seq === querySequence) {
        order.value = null;
        balance.value = null;
        allowance.value = null;
        lookupError.value = `Failed to query order: ${err.message || err}`;
      }
      return;
    }

    const status = order.value?.status;
    if (status !== ORDER_STATUS.PAID && status !== ORDER_STATUS.REFUNDED) return;

    // Publish the contract state first. History can be slow or unavailable.
    try {
      const head = await d.rpc.getBlockNumber();
      if (seq !== querySequence) return;
      const filters = d.processor.filters;
      const lookups = [
        ["paymentHash", filters.PaymentRecorded(sel.id)],
      ];
      if (status === ORDER_STATUS.REFUNDED) lookups.push(["refundHash", filters.RefundRecorded(sel.id)]);
      const results = await Promise.allSettled(lookups.map(([, filter]) =>
        recentEvents(d.processor, filter, d.deploymentBlock, head, 1)
      ));
      if (seq !== querySequence) return;
      results.forEach((result, index) => {
        const hash = result.status === "fulfilled" && result.value[0]?.transactionHash;
        if (hash) order.value[lookups[index][0]] = hash;
        else lookupError.value = "Some transaction hashes are unavailable. Look up this order again to retry.";
      });
    } catch {
      if (seq === querySequence) lookupError.value = "Transaction history is unavailable. Look up this order again to retry.";
    }
  }

  async function lookup(rawLabel) {
    if (!rawLabel || !rawLabel.trim()) return;

    try {
      const label = rawLabel.trim();
      const id = orderId(label);
      selected.value = { id, label };
      order.value = null;
      lookupError.value = "";

      await refresh();
    } catch (err) {
      lookupError.value = err.message || "Failed to calculate order ID";
    }
  }

  return {
    selected,
    order,
    balance,
    allowance,
    lookupError,
    hasSufficientBalance,
    requiresApproval,
    lookup,
    refresh,
  };
}
