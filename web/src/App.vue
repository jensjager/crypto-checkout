<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { linkedOrder, ORDER_STATUS } from "./chain.js";
import { useWallet } from "./composables/useWallet.js";
import { useDeployment } from "./composables/useDeployment.js";
import { useOrder } from "./composables/useOrder.js";
import { usePayments, ACTION_LABELS } from "./composables/usePayments.js";
import { createStorage } from "./services/storage.js";

import AppHeader from "./components/AppHeader.vue";
import WalletPanel from "./components/WalletPanel.vue";
import CreateOrderPanel from "./components/CreateOrderPanel.vue";
import OrderLookupPanel from "./components/OrderLookupPanel.vue";
import WalletFeedback from "./components/WalletFeedback.vue";
import RecentPayments from "./components/RecentPayments.vue";
import ObservationsTable from "./components/ObservationsTable.vue";

const wallet = useWallet();
const deploymentService = useDeployment();

const createError = ref("");
const actionError = ref("");
const linkError = ref("");

const isMerchant = computed(() =>
  deploymentService.isMerchant(wallet.account.value)
);

const orderManager = useOrder(
  deploymentService.deployment,
  wallet.account,
  wallet.isLocalChain
);

function isOrderVisibleAsPaid(id) {
  if (
    orderManager.selected.value?.id !== id ||
    orderManager.order.value?.id !== id ||
    orderManager.order.value?.status !== ORDER_STATUS.PAID
  ) {
    return false;
  }
  const el = document.querySelector("[data-order-status]");
  return Boolean(
    el &&
      el.dataset.orderId === id &&
      el.textContent?.trim() === "Paid" &&
      el.getClientRects().length > 0
  );
}

const payments = usePayments(
  deploymentService.deployment,
  wallet.account,
  wallet.isLocalChain,
  {
    refreshOrder: () => orderManager.refresh(),
    isOrderSelected: (id) => orderManager.selected.value?.id === id,
    isOrderVisibleAsPaid,
  }
);

let storage = null;

watch(
  [wallet.account, wallet.isLocalChain],
  async ([currentAccount, isLocal]) => {
    createError.value = "";
    actionError.value = "";
    await orderManager.refresh();
    if (currentAccount && isLocal && isMerchant.value) {
      await payments.fetchHistory();
    }
  }
);

async function loadCheckout() {
  await deploymentService.load();
  const deployment = deploymentService.deployment.value;
  if (!deployment) return;

  storage = createStorage(deployment.key);
  payments.initStorage();
  try {
    const label = linkedOrder(window.location.href, deployment.key) ?? storage.get("last-order")?.label;
    if (label) await orderManager.lookup(label);
  } catch (error) {
    linkError.value = error.message;
  }
  if (wallet.account.value && wallet.isLocalChain.value && isMerchant.value) {
    await payments.fetchHistory();
  }
}

onMounted(loadCheckout);

async function handleOrderLookup(label) {
  actionError.value = "";
  linkError.value = "";
  // A deliberate manual selection replaces any link that opened this page.
  const url = new URL(window.location.href);
  if (url.searchParams.has("order") || url.searchParams.has("deployment")) {
    url.searchParams.delete("order");
    url.searchParams.delete("deployment");
    window.history.replaceState(window.history.state, "", url);
  }
  if (storage) {
    storage.set("last-order", { label });
  }
  await orderManager.lookup(label);
}

async function handleCreateOrder({ label, amount }) {
  createError.value = "";
  try {
    await payments.createOrderRequest(label, amount);
    await handleOrderLookup(label);
  } catch (err) {
    createError.value = err.message || "Could not create order.";
  }
}

function selectedOrderWithLabel() {
  return {
    ...orderManager.order.value,
    label: orderManager.selected.value?.label,
  };
}

async function handleApprove() {
  if (!orderManager.order.value) return;
  actionError.value = "";
  try {
    await payments.approveSpending(
      selectedOrderWithLabel(),
      orderManager.balance.value,
      orderManager.allowance.value
    );
  } catch (err) {
    actionError.value = err.message || "Could not approve spending.";
  }
}

async function handlePay() {
  if (!orderManager.order.value) return;
  actionError.value = "";
  try {
    await payments.payOrder(
      selectedOrderWithLabel(),
      orderManager.balance.value,
      orderManager.allowance.value
    );
  } catch (err) {
    actionError.value = err.message || "Could not pay order.";
  }
}

async function handleApproveRefund() {
  if (!orderManager.order.value) return;
  actionError.value = "";
  try {
    await payments.approveRefundSpending(
      selectedOrderWithLabel(),
      orderManager.balance.value,
      orderManager.allowance.value
    );
  } catch (err) {
    actionError.value = err.message || "Could not approve refund spending.";
  }
}

async function handleRefund() {
  if (!orderManager.order.value) return;
  actionError.value = "";
  try {
    await payments.refundOrder(
      selectedOrderWithLabel(),
      orderManager.balance.value,
      orderManager.allowance.value
    );
  } catch (err) {
    actionError.value = err.message || "Could not refund order.";
  }
}
</script>

<template>
  <div class="page">
    <AppHeader />

    <main>
      <h1>Order checkout</h1>
      <p class="intro">
        Create, pay, or refund fixed-price DEMO orders on the local chain.
      </p>

      <section v-if="!deploymentService.isReady.value" class="panel">
        <p role="status">
          {{ deploymentService.error.value || "Loading the local checkout…" }}
        </p>
        <button
          :disabled="deploymentService.isLoading.value"
          @click="loadCheckout"
        >
          Retry connection
        </button>
      </section>

      <template v-else>
        <WalletPanel
          :account="wallet.account.value"
          :chain-id="wallet.chainId.value"
          :balance="orderManager.balance.value"
          :is-local="wallet.isLocalChain.value"
          :is-merchant="isMerchant"
          :wallet-error="wallet.walletError.value"
          :format-amount="deploymentService.formatAmount"
          @connect="wallet.connect"
          @switch-network="wallet.switchNetwork"
          @refresh="wallet.syncState"
        />

        <CreateOrderPanel
          v-if="isMerchant && wallet.isLocalChain.value"
          :can-write="payments.canTransact.value"
          :validation-error="createError"
          @create="handleCreateOrder"
          @clear-error="createError = ''"
        />

        <OrderLookupPanel
          :deployment="deploymentService.deployment.value"
          :selected="orderManager.selected.value"
          :order="orderManager.order.value"
          :lookup-error="linkError || orderManager.lookupError.value"
          :action-error="actionError"
          :account="wallet.account.value"
          :is-local="wallet.isLocalChain.value"
          :is-merchant="isMerchant"
          :can-write="payments.canTransact.value"
          :balance="orderManager.balance.value"
          :allowance="orderManager.allowance.value"
          :has-sufficient-balance="orderManager.hasSufficientBalance.value"
          :requires-approval="orderManager.requiresApproval.value"
          :format-amount="deploymentService.formatAmount"
          @lookup="handleOrderLookup"
          @approve="handleApprove"
          @pay="handlePay"
          @approve-refund="handleApproveRefund"
          @refund="handleRefund"
          @clear-error="actionError = ''"
        />

        <WalletFeedback
          :pending="payments.pendingTx.value"
          :feedback-message="payments.feedbackMessage.value"
          :feedback-type="payments.feedbackType.value"
          :feedback-account="payments.feedbackAccount.value"
          :is-local="wallet.isLocalChain.value"
          :action-labels="ACTION_LABELS"
          :truncate-address="deploymentService.truncateAddress"
        />

        <RecentPayments
          v-if="isMerchant && wallet.isLocalChain.value"
          :history="payments.paymentHistory.value"
          :history-error="payments.historyError.value"
          :format-amount="deploymentService.formatAmount"
          :truncate-address="deploymentService.truncateAddress"
          @refresh="payments.fetchHistory"
        />

        <ObservationsTable
          :measurements="payments.measurements.value"
          :action-labels="ACTION_LABELS"
        />
      </template>
    </main>

    <footer>
      University of Tartu · Local course prototype · No real funds
    </footer>
  </div>
</template>
