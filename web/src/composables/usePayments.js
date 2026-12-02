import { ref, computed, nextTick, watch, onMounted, onUnmounted, getCurrentInstance } from "vue";
import { BrowserProvider, Interface } from "ethers";
import { CHAIN_ID, ORDER_STATUS, matchingReceipt, orderId, readAmount, same } from "../chain.js";
import { createStorage } from "../services/storage.js";

export const ACTION_LABELS = {
  create: "Create request",
  approve: "Approve DEMO",
  pay: "Pay request",
  refund: "Refund order",
};

const processorLogInterface = new Interface([
  "event RequestCreated(bytes32 indexed id,uint256 amount)",
  "event PaymentRecorded(bytes32 indexed id,address indexed payer,uint256 amount)",
  "event RefundRecorded(bytes32 indexed id,address indexed payer,uint256 amount)",
]);

function isCompleteSubmission(tx) {
  if (!tx || !tx.kind || !tx.hash || !tx.owner || !tx.amount) return false;
  if (!["create", "approve", "pay", "refund"].includes(tx.kind)) return false;
  if (tx.kind !== "approve" && !tx.id) return false;
  if (tx.kind === "refund" && !tx.payer) return false;
  try {
    return BigInt(tx.amount) > 0n;
  } catch {
    return false;
  }
}

async function tryEstablishFromChain(deployment, tx, receipt) {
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
      event = processorLogInterface.parseLog(log);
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

/**
 * Manages transaction execution (create, approve, pay, refund), receipt verification, and local observations.
 */
export function usePayments(deploymentRef, accountRef, isLocalChainRef, hooks = {}) {
  const isSigning = ref(false);
  const pendingTx = ref(null);
  const feedbackMessage = ref("");
  const feedbackType = ref("neutral");
  const feedbackAccount = ref("");
  const feedbackLabel = ref("");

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

  function setFeedback(text, type = "neutral", meta = {}) {
    const targetAccount = meta.account ?? accountRef.value ?? "";
    const targetLabel = meta.label ?? "";
    const key = targetAccount.toLowerCase();

    if (text) {
      feedbackByAccount.set(key, {
        message: text,
        type,
        account: targetAccount,
        label: targetLabel,
      });
    } else {
      feedbackByAccount.delete(key);
    }

    if (same(targetAccount, accountRef.value) || (!targetAccount && !accountRef.value)) {
      feedbackMessage.value = text;
      feedbackType.value = type;
      feedbackAccount.value = targetAccount;
      feedbackLabel.value = targetLabel;
    }
  }

  function parseError(error) {
    if ([4001, "ACTION_REJECTED"].includes(error.code) || error.info?.error?.code === 4001) {
      return "Rejected in the wallet. No transaction was submitted.";
    }
    return error.reason || error.shortMessage || error.message || "Execution error";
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
    feedbackLabel.value = savedFeedback?.label || "";

    const savedPending = storage && currentAccount ? storage.get(`pending/${key}`, null) : null;
    pendingTx.value = savedPending;

    if (savedPending && !isCompleteSubmission(savedPending)) {
      setFeedback(
        "Saved browser data is incomplete; outcome unverified until established from chain.",
        "neutral",
        { account: currentAccount, label: savedPending.label || "" }
      );
    }

    if (savedPending && isLocalChainRef.value) {
      void checkPending();
    }
  }

  function initStorage() {
    syncAccountState();
  }

  watch([deploymentRef, accountRef], () => {
    syncAccountState();
  });

  watch(isLocalChainRef, (isLocal) => {
    if (isLocal && pendingTx.value) {
      void checkPending();
    }
  });

  async function executeTransaction(kind, label, amountStr, buildPopulatedTx, extra = {}) {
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

      setFeedback(`Confirm “${ACTION_LABELS[kind]}” in your wallet.`, "neutral", {
        account: currentAccount,
        label,
      });

      const populatedTx = await buildPopulatedTx(signer, deployment);
      const txHash = await signer.sendUncheckedTransaction({
        ...populatedTx,
        chainId: CHAIN_ID,
      });

      const submission = {
        kind,
        label,
        id: orderId(label),
        amount: amountStr,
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
        setFeedback("Submitted to network. Waiting for block confirmation…", "neutral", {
          account: currentAccount,
          label,
        });
        void checkPending();
      }
    } catch (err) {
      const isRejection = [4001, "ACTION_REJECTED"].includes(err.code) || err.info?.error?.code === 4001;
      setFeedback(parseError(err), isRejection ? "neutral" : "error", {
        account: currentAccount,
        label,
      });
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

    await executeTransaction("create", cleanLabel, parsedAmount.toString(), async () => {
      return deployment.processor.createRequest.populateTransaction(id, parsedAmount);
    });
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

    await executeTransaction("approve", order.label, order.amount.toString(), async () => {
      return deployment.token.approve.populateTransaction(deployment.processorAddress, order.amount);
    });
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

    await executeTransaction("pay", order.label, order.amount.toString(), async () => {
      return deployment.processor.pay.populateTransaction(order.id);
    });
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

    await executeTransaction("approve", order.label, order.amount.toString(), async () => {
      return deployment.token.approve.populateTransaction(deployment.processorAddress, order.amount);
    });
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
      order.amount.toString(),
      async () => deployment.processor.refund.populateTransaction(order.id),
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

  async function checkPending() {
    if (activeCheckPromise) return activeCheckPromise;
    const tx = pendingTx.value;
    const deployment = deploymentRef.value;

    if (!tx || !deployment || !isLocalChainRef.value) return;

    activeCheckPromise = (async () => {
      try {
      const receipt = await deployment.rpc.getTransactionReceipt(tx.hash);
      if (!receipt || pendingTx.value?.hash !== tx.hash) return;

      const receiptObservedTime = performance.now();
      const complete = isCompleteSubmission(tx);
      let isValid = false;
      let establishedFromChain = false;

      if (complete) {
        isValid = matchingReceipt(deployment, tx, receipt);
        if (isValid && tx.kind === "pay") {
          const onChainOrder = await deployment.processor.getRequest(tx.id);
          isValid =
            Number(onChainOrder.status) === ORDER_STATUS.PAID &&
            same(onChainOrder.payer, tx.owner) &&
            onChainOrder.amount === BigInt(tx.amount);
        } else if (isValid && tx.kind === "refund") {
          const onChainOrder = await deployment.processor.getRequest(tx.id);
          isValid =
            Number(onChainOrder.status) === ORDER_STATUS.REFUNDED &&
            same(onChainOrder.payer, tx.payer) &&
            onChainOrder.amount === BigInt(tx.amount);
        }
      } else if (receipt.status === 1) {
        establishedFromChain = await tryEstablishFromChain(deployment, tx, receipt);
      }

      if (pendingTx.value?.hash !== tx.hash) return;

      const displayLabel = tx.label || tx.id || "Transaction";
      let outcomeText;
      let outcomeType;

      if (receipt.status === 0) {
        outcomeText = `${displayLabel}: Transaction reverted on chain.`;
        outcomeType = "error";
      } else if (!complete) {
        if (establishedFromChain) {
          outcomeText = `${displayLabel}: ${successCopy(tx, deployment)} (Established from chain.)`;
          outcomeType = "success";
        } else {
          outcomeText = `${displayLabel}: Outcome unverified because saved browser data was incomplete. Check the order status on chain.`;
          outcomeType = "neutral";
        }
      } else if (!isValid) {
        outcomeText = `${displayLabel}: Transaction included, but it does not match this order or action.`;
        outcomeType = "error";
      } else {
        outcomeText = `${displayLabel}: ${successCopy(tx, deployment)}`;
        outcomeType = "success";
      }

      setFeedback(outcomeText, outcomeType, {
        account: tx.owner,
        label: tx.label || "",
      });

      pendingTx.value = null;
      if (storage && tx.owner) {
        storage.set(`pending/${tx.owner.toLowerCase()}`, null);
      }

      const wasLive = tx.hash === trackedLiveHash;
      trackedLiveHash = "";

      if (isValid) {
        const record = {
          action: tx.kind,
          label: tx.label,
          hash: tx.hash,
          gas: receipt.gasUsed.toString(),
          ms: null,
        };

        measurements.value = [record, ...measurements.value].slice(0, 30);
        if (storage) {
          storage.set("measurements", measurements.value);
        }
      }

      if (hooks.refreshOrder) {
        await hooks.refreshOrder();
      }

      // Measure NFR3 only for a live payment in a visible tab where the matching order renders Paid.
      if (
        isValid &&
        tx.kind === "pay" &&
        wasLive &&
        document.visibilityState === "visible" &&
        same(accountRef.value, tx.owner) &&
        hooks.isOrderSelected?.(tx.id)
      ) {
        await nextTick();
        if (document.visibilityState === "visible") {
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          );
          if (
            document.visibilityState === "visible" &&
            same(accountRef.value, tx.owner) &&
            hooks.isOrderVisibleAsPaid?.(tx.id)
          ) {
            const item = measurements.value.find((m) => m.hash === tx.hash);
            if (item) {
              item.ms = Math.round(performance.now() - receiptObservedTime);
              if (storage) {
                storage.set("measurements", measurements.value);
              }
            }
          }
        }
      }

      if (same(accountRef.value, deployment.merchantAddress)) {
        await fetchHistory();
      }
    } catch {
      // Transaction still unmined or node temporarily unreachable; keep polling
    } finally {
      activeCheckPromise = null;
    }
    })();
    return activeCheckPromise;
  }

  async function fetchHistory() {
    const deployment = deploymentRef.value;
    if (!deployment || !isLocalChainRef.value) return;

    try {
      const [paymentLogs, refundLogs] = await Promise.all([
        deployment.processor.queryFilter(
          deployment.processor.filters.PaymentRecorded(),
          deployment.deploymentBlock
        ),
        deployment.processor.queryFilter(
          deployment.processor.filters.RefundRecorded(),
          deployment.deploymentBlock
        ),
      ]);

      const refundByOrder = new Map(
        refundLogs.map((evt) => [
          evt.args.id.toLowerCase(),
          {
            refundHash: evt.transactionHash,
          },
        ])
      );

      paymentHistory.value = paymentLogs
        .slice(-10)
        .reverse()
        .map((evt) => {
          const refund = refundByOrder.get(evt.args.id.toLowerCase());
          return {
            id: evt.args.id,
            payer: evt.args.payer,
            amount: evt.args.amount,
            paymentHash: evt.transactionHash,
            refundHash: refund?.refundHash || "",
            refunded: Boolean(refund),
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
    isSigning,
    pendingTx,
    feedbackMessage,
    feedbackType,
    feedbackAccount,
    feedbackLabel,
    paymentHistory,
    historyError,
    measurements,
    canTransact,
    initStorage,
    createOrderRequest,
    approveSpending,
    payOrder,
    approveRefundSpending,
    refundOrder,
    fetchHistory,
    checkPending,
  };
}
