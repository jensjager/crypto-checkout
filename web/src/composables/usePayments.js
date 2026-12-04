import { ref, computed, nextTick, watch, onMounted, onUnmounted, getCurrentInstance } from "vue";
import { BrowserProvider } from "ethers";
import { CHAIN_ID, ORDER_STATUS, isCompleteSubmission, isWalletRejection, orderId, readAmount, same } from "../chain.js";
import { recentEvents } from "../services/eventHistory.js";
import { verifySubmission } from "../services/verifySubmission.js";
import { createStorage } from "../services/storage.js";

export const ACTION_LABELS = {
  create: "Create request",
  approve: "Approve DEMO",
  pay: "Pay request",
  refund: "Refund order",
};

export function usePayments(deploymentRef, accountRef, isLocalChainRef, hooks = {}) {
  const isSigning = ref(false);
  const pendingTx = ref(null);
  const feedbackMessage = ref("");
  const feedbackType = ref("neutral");
  const feedbackAccount = ref("");

  const paymentHistory = ref([]);
  const historyError = ref("");
  const measurements = ref([]);

  const feedbackByAccount = new Map();
  let storage = null;
  let storageKey = "";
  let pollInterval = null;
  let activeCheckPromise = null;
  let trackedLiveHash = "";

  const canTransact = computed(() =>
    Boolean(
      deploymentRef.value &&
      accountRef.value &&
      isLocalChainRef.value &&
      !isSigning.value &&
      !pendingTx.value
    )
  );

  function setFeedback(text, type = "neutral", targetAccount = accountRef.value || "") {
    const key = targetAccount.toLowerCase();

    if (text) {
      feedbackByAccount.set(key, {
        message: text,
        type,
        account: targetAccount,
      });
    } else {
      feedbackByAccount.delete(key);
    }

    if (same(targetAccount, accountRef.value) || (!targetAccount && !accountRef.value)) {
      feedbackMessage.value = text;
      feedbackType.value = type;
      feedbackAccount.value = targetAccount;
    }
  }

  function ensureStorage() {
    const deployment = deploymentRef.value;
    if (!deployment) {
      storage = null;
      storageKey = "";
      return;
    }
    if (storageKey !== deployment.key) {
      storage = createStorage(deployment.key);
      storageKey = deployment.key;
      measurements.value = storage.get("measurements", []);
    }
  }

  function syncAccountState() {
    ensureStorage();
    const currentAccount = accountRef.value || "";
    const key = currentAccount.toLowerCase();

    const savedFeedback = feedbackByAccount.get(key);
    feedbackMessage.value = savedFeedback?.message || "";
    feedbackType.value = savedFeedback?.type || "neutral";
    feedbackAccount.value = savedFeedback?.account || "";

    const savedPending = storage && currentAccount ? storage.get(`pending/${key}`, null) : null;
    pendingTx.value = savedPending;

    if (savedPending && !isCompleteSubmission(savedPending)) {
      setFeedback(
        "Saved browser data is incomplete; outcome unverified until established from chain.",
        "neutral",
        currentAccount
      );
    }

    if (savedPending && isLocalChainRef.value) {
      void checkPending();
    }
  }

  watch([deploymentRef, accountRef], syncAccountState);

  watch(isLocalChainRef, (isLocal) => {
    if (isLocal && pendingTx.value) {
      void checkPending();
    }
  });

  async function executeTransaction(kind, label, amount, buildTransaction, extra = {}) {
    const deployment = deploymentRef.value;
    const currentAccount = accountRef.value;

    if (!canTransact.value) return;
    ensureStorage();

    isSigning.value = true;
    try {
      const walletProvider = new BrowserProvider(window.ethereum);
      const signer = await walletProvider.getSigner(currentAccount);

      const [network, block] = await Promise.all([
        walletProvider.getNetwork(),
        walletProvider.getBlock(deployment.deploymentBlock),
      ]);

      if (
        Number(network.chainId) !== CHAIN_ID ||
        !same(block?.hash, deployment.deploymentHash) ||
        (deployment.instanceId &&
          (await deployment.rpc.send("hardhat_metadata", [])).instanceId !== deployment.instanceId)
      ) {
        throw new Error("Wallet is not pointing to this deployment. Check your RPC endpoint.");
      }

      setFeedback(`Confirm “${ACTION_LABELS[kind]}” in your wallet.`, "neutral", currentAccount);

      const populatedTx = await buildTransaction();
      const txHash = await signer.sendUncheckedTransaction({
        ...populatedTx,
        chainId: CHAIN_ID,
      });

      const submission = {
        kind,
        label,
        id: orderId(label),
        amount: amount.toString(),
        owner: currentAccount,
        hash: txHash,
        ...extra,
      };

      if (storage) {
        storage.set(`pending/${currentAccount.toLowerCase()}`, submission);
      }

      if (same(accountRef.value, currentAccount)) {
        trackedLiveHash = txHash;
        pendingTx.value = submission;
        setFeedback("Submitted to network. Waiting for block confirmation…", "neutral", currentAccount);
        void checkPending();
      }
    } catch (err) {
      const rejected = isWalletRejection(err);
      const message = rejected
        ? "Rejected in the wallet. No transaction was submitted."
        : err.reason || err.shortMessage || err.message || "Execution error";
      setFeedback(message, rejected ? "neutral" : "error", currentAccount);
    } finally {
      isSigning.value = false;
    }
  }

  async function createOrderRequest(label, amountString) {
    const deployment = deploymentRef.value;
    const currentAccount = accountRef.value;
    const cleanLabel = label.trim();

    if (!cleanLabel) throw new Error("Order reference is required.");
    if (!same(currentAccount, deployment.merchantAddress)) {
      throw new Error("Only the merchant can create order requests.");
    }

    const id = orderId(cleanLabel);
    const existing = await deployment.processor.getRequest(id);
    if (existing.status !== 0n) {
      throw new Error("This order reference already exists.");
    }

    const parsedAmount = readAmount(amountString, deployment.decimals);

    await executeTransaction("create", cleanLabel, parsedAmount, () =>
      deployment.processor.createRequest.populateTransaction(id, parsedAmount)
    );
  }

  function submitApproval(order) {
    const deployment = deploymentRef.value;
    return executeTransaction("approve", order.label, order.amount, () =>
      deployment.token.approve.populateTransaction(deployment.processorAddress, order.amount)
    );
  }

  async function approveSpending(order, currentBalance, currentAllowance) {
    const deployment = deploymentRef.value;
    const currentAccount = accountRef.value;

    if (same(currentAccount, deployment.merchantAddress)) {
      throw new Error("Merchants cannot approve customer payments.");
    }
    if (order.status !== ORDER_STATUS.OPEN) {
      throw new Error("Only Open orders can be approved.");
    }
    if (currentBalance === null || currentBalance < order.amount) {
      throw new Error("Insufficient DEMO for this order.");
    }
    if (currentAllowance !== null && currentAllowance >= order.amount) {
      throw new Error("Allowance already covers this order.");
    }

    await submitApproval(order);
  }

  async function payOrder(order, currentBalance, currentAllowance) {
    const deployment = deploymentRef.value;
    const currentAccount = accountRef.value;

    if (same(currentAccount, deployment.merchantAddress)) {
      throw new Error("Merchants cannot pay their own orders.");
    }
    if (order.status !== ORDER_STATUS.OPEN) {
      throw new Error("Only Open orders can be paid.");
    }
    if (currentBalance === null || currentBalance < order.amount) {
      throw new Error("Insufficient DEMO for this order.");
    }
    if (currentAllowance === null || currentAllowance < order.amount) {
      throw new Error("Approve spending before paying.");
    }

    await executeTransaction("pay", order.label, order.amount, () =>
      deployment.processor.pay.populateTransaction(order.id)
    );
  }

  async function approveRefundSpending(order, currentBalance, currentAllowance) {
    const deployment = deploymentRef.value;
    const currentAccount = accountRef.value;

    if (!same(currentAccount, deployment.merchantAddress)) {
      throw new Error("Only the merchant can approve a refund.");
    }
    if (order.status !== ORDER_STATUS.PAID) {
      throw new Error("Only Paid orders can be refunded.");
    }
    if (currentBalance === null || currentBalance < order.amount) {
      throw new Error("Insufficient DEMO to refund this order.");
    }
    if (currentAllowance !== null && currentAllowance >= order.amount) {
      throw new Error("Refund allowance already covers this order.");
    }

    await submitApproval(order);
  }

  async function refundOrder(order, currentBalance, currentAllowance) {
    const deployment = deploymentRef.value;
    const currentAccount = accountRef.value;

    if (!same(currentAccount, deployment.merchantAddress)) {
      throw new Error("Only the merchant can refund an order.");
    }
    if (order.status !== ORDER_STATUS.PAID) {
      throw new Error("Only Paid orders can be refunded.");
    }
    if (currentBalance === null || currentBalance < order.amount) {
      throw new Error("Insufficient DEMO to refund this order.");
    }
    if (currentAllowance === null || currentAllowance < order.amount) {
      throw new Error("Approve refund spending before refunding.");
    }

    await executeTransaction(
      "refund",
      order.label,
      order.amount,
      () => deployment.processor.refund.populateTransaction(order.id),
      { payer: order.payer }
    );
  }

  function successCopy(tx, deployment) {
    if (tx.kind === "create") return "Order created.";
    if (tx.kind === "approve") {
      return same(tx.owner, deployment.merchantAddress)
        ? "Refund spending approved. Order remains Paid."
        : "Spending approved. Order remains Open.";
    }
    if (tx.kind === "pay") return "Payment received.";
    return "Refund confirmed.";
  }

  function receiptFeedback(outcome, tx, deployment) {
    switch (outcome) {
      case "verified": return ["success", successCopy(tx, deployment)];
      case "recovered": return ["success", successCopy(tx, deployment) + " (Established from chain.)"];
      case "reverted": return ["error", "Transaction reverted on chain."];
      case "incomplete": return ["neutral", "Outcome unverified because saved browser data was incomplete. Check the order status on chain."];
      default: return ["error", "Transaction included, but it does not match this order or action."];
    }
  }

  async function measureDisplayedPayment(tx, receiptObservedTime) {
    if (document.visibilityState !== "visible" || !same(accountRef.value, tx.owner) ||
        !hooks.isOrderSelected?.(tx.id)) return;

    await nextTick();
    if (document.visibilityState !== "visible") return;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    // The user may switch tabs, accounts or orders while the frame is pending.
    if (document.visibilityState !== "visible" || !same(accountRef.value, tx.owner) ||
        !hooks.isOrderVisibleAsPaid?.(tx.id)) return;
    const item = measurements.value.find(record => record.hash === tx.hash);
    if (item) {
      item.ms = Math.round(performance.now() - receiptObservedTime);
      storage?.set("measurements", measurements.value);
    }
  }

  async function settlePending(deployment, tx) {
    const receipt = await deployment.rpc.getTransactionReceipt(tx.hash);
    if (!receipt || pendingTx.value?.hash !== tx.hash) return;

    const receiptObservedTime = performance.now();
    const outcome = await verifySubmission(deployment, tx, receipt);
    if (pendingTx.value?.hash !== tx.hash) return;

    const [type, message] = receiptFeedback(outcome, tx, deployment);
    const label = tx.label || tx.id || "Transaction";
    setFeedback(`${label}: ${message}`, type, tx.owner ?? accountRef.value ?? "");
    pendingTx.value = null;
    if (tx.owner) storage?.set(`pending/${tx.owner.toLowerCase()}`, null);

    const wasLive = tx.hash === trackedLiveHash;
    trackedLiveHash = "";
    if (outcome === "verified") {
      const record = {
        action: tx.kind,
        label: tx.label,
        hash: tx.hash,
        gas: receipt.gasUsed.toString(),
        ms: null,
      };
      measurements.value = [record, ...measurements.value].slice(0, 30);
      storage?.set("measurements", measurements.value);
    }

    await hooks.refreshOrder?.();
    if (outcome === "verified" && tx.kind === "pay" && wasLive) {
      await measureDisplayedPayment(tx, receiptObservedTime);
    }
    if (same(accountRef.value, deployment.merchantAddress)) await fetchHistory();
  }

  async function checkPending() {
    if (activeCheckPromise) return activeCheckPromise;
    const deployment = deploymentRef.value;
    const tx = pendingTx.value;
    if (!tx || !deployment || !isLocalChainRef.value) return;

    activeCheckPromise = settlePending(deployment, tx)
      .catch(() => {
        // A temporarily unavailable node leaves an unverified submission pending.
      })
      .finally(() => { activeCheckPromise = null; });
    return activeCheckPromise;
  }

  async function fetchHistory() {
    const deployment = deploymentRef.value;
    if (!deployment || !isLocalChainRef.value) return;

    try {
      const { processor, rpc, deploymentBlock } = deployment;
      const head = await rpc.getBlockNumber();
      const paymentLogs = await recentEvents(processor, processor.filters.PaymentRecorded(), deploymentBlock, head, 10);
      const ids = paymentLogs.map(event => event.args.id);
      const refundLogs = ids.length
        ? await recentEvents(processor, processor.filters.RefundRecorded(ids), paymentLogs.at(-1).blockNumber, head, ids.length)
        : [];

      const refundByOrder = new Map(
        refundLogs.map(event => [event.args.id.toLowerCase(), event.transactionHash])
      );

      paymentHistory.value = paymentLogs
        .map((evt) => {
          const refundHash = refundByOrder.get(evt.args.id.toLowerCase()) || "";
          return {
            id: evt.args.id,
            payer: evt.args.payer,
            amount: evt.args.amount,
            paymentHash: evt.transactionHash,
            refundHash,
            refunded: Boolean(refundHash),
          };
        });
      historyError.value = "";
    } catch (err) {
      historyError.value = `Failed to fetch payments: ${err.message || err}`;
    }
  }

  if (getCurrentInstance()) {
    onMounted(() => {
      pollInterval = window.setInterval(checkPending, 800);
    });

    onUnmounted(() => {
      if (pollInterval) clearInterval(pollInterval);
    });
  }

  return {
    pendingTx,
    feedbackMessage,
    feedbackType,
    feedbackAccount,
    paymentHistory,
    historyError,
    measurements,
    canTransact,
    initStorage: syncAccountState,
    createOrderRequest,
    approveSpending,
    payOrder,
    approveRefundSpending,
    refundOrder,
    fetchHistory,
    checkPending,
  };
}
