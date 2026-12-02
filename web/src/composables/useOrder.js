import { ref, computed } from "vue";
import { ORDER_STATUS, orderId } from "../chain.js";

/**
 * Manages order lookup, status verification, and token balances for the active account.
 */
export function useOrder(deploymentRef, accountRef, isLocalChainRef) {
  const selected = ref(null);
  const order = ref(null);
  const balance = ref(null);
  const allowance = ref(null);
  const lookupError = ref("");

  let querySequence = 0;

  const isCurrentOrderOpen = computed(() => order.value?.status === ORDER_STATUS.OPEN);
  const isCurrentOrderPaid = computed(() => order.value?.status === ORDER_STATUS.PAID);
  const isCurrentOrderRefunded = computed(() => order.value?.status === ORDER_STATUS.REFUNDED);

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

      if (orderData) {
        const status = Number(orderData.status);
        let paymentHash = "";
        let refundHash = "";

        if (status === ORDER_STATUS.PAID || status === ORDER_STATUS.REFUNDED) {
          const [paymentEvents, refundEvents] = await Promise.all([
            d.processor.queryFilter(
              d.processor.filters.PaymentRecorded(sel.id),
              d.deploymentBlock
            ),
            status === ORDER_STATUS.REFUNDED
              ? d.processor.queryFilter(
                  d.processor.filters.RefundRecorded(sel.id),
                  d.deploymentBlock
                )
              : Promise.resolve([]),
          ]);

          if (seq !== querySequence) return;

          paymentHash = paymentEvents.at(-1)?.transactionHash || "";
          refundHash = refundEvents.at(-1)?.transactionHash || "";
        }

        order.value = {
          id: sel.id,
          amount: orderData.amount,
          payer: orderData.payer,
          status,
          paymentHash,
          refundHash,
        };
      } else {
        order.value = null;
      }

      lookupError.value = "";
    } catch (err) {
      if (seq === querySequence) {
        order.value = null;
        balance.value = null;
        allowance.value = null;
        lookupError.value = `Failed to query order: ${err.message || err}`;
      }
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

  function reset() {
    selected.value = null;
    order.value = null;
    balance.value = null;
    allowance.value = null;
    lookupError.value = "";
  }

  return {
    selected,
    order,
    balance,
    allowance,
    lookupError,
    isCurrentOrderOpen,
    isCurrentOrderPaid,
    isCurrentOrderRefunded,
    hasSufficientBalance,
    requiresApproval,
    lookup,
    refresh,
    reset,
  };
}
