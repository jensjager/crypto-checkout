<template>
  <section class="panel">
    <h2>Find an order</h2>
    <form @submit.prevent="handleLookup">
      <label>
        Order reference
        <input
          v-model="inputLabel"
          placeholder="e.g. COURSE-001"
          required
          @input="$emit('clear-error')"
        />
      </label>
      <button type="submit" class="light">Look up request</button>
    </form>

    <p class="small muted">References are case-sensitive.</p>

    <p v-if="lookupError" class="error" role="status">{{ lookupError }}</p>

    <div v-if="selected && order" class="summary">
      <div class="row">
        <h3 class="wrap">{{ selected.label }}</h3>
        <span
          class="status"
          data-order-status
          :data-order-id="order.id"
        >
          {{ statusLabels[order.status] || "Unknown" }}
        </span>
      </div>

      <p v-if="order.status === ORDER_STATUS.NONE">
        No request with this reference exists on this deployment.
      </p>

      <template v-else>
        <p class="price">{{ formatAmount(order.amount) }} <span>DEMO</span></p>

        <dl>
          <dt>Recipient</dt>
          <dd class="mono">{{ deployment?.merchantAddress }}</dd>

          <template v-if="order.status === ORDER_STATUS.PAID || order.status === ORDER_STATUS.REFUNDED">
            <dt>{{ order.status === ORDER_STATUS.REFUNDED ? "Original payer" : "Paid by" }}</dt>
            <dd class="mono">{{ order.payer }}</dd>

            <dt v-if="order.paymentHash">Payment transaction</dt>
            <dd v-if="order.paymentHash" class="mono">{{ order.paymentHash }}</dd>
          </template>

          <template v-if="order.status === ORDER_STATUS.REFUNDED && order.refundHash">
            <dt>Refund transaction</dt>
            <dd class="mono">{{ order.refundHash }}</dd>
          </template>
        </dl>

        <PaymentLink
          v-if="isMerchant && isLocal && isSelectionCurrent"
          :key="order.id"
          :label="selected.label"
          :deployment-key="deployment.key"
        />

        <p v-if="actionError" class="error" role="status">{{ actionError }}</p>

        <div v-if="order.status === ORDER_STATUS.OPEN && !isMerchant">
          <p v-if="!isSelectionCurrent" class="error">
            Look up the edited reference before confirming an action.
          </p>
          <p v-if="account && isLocal && balance !== null && !hasSufficientBalance" class="error">
            Insufficient DEMO for this order.
          </p>

          <p class="small">
            1. Approve spending (does not transfer DEMO).
          </p>
          <div class="actions">
            <button
              class="light"
              :disabled="!canWrite || !isSelectionCurrent || !hasSufficientBalance || !requiresApproval"
              @click="$emit('approve')"
            >
              {{ allowance !== null && !requiresApproval ? "Allowance already sufficient" : "Approve spending" }}
            </button>
          </div>

          <p class="small">
            2. Pay the merchant and record this order as Paid.
          </p>
          <div class="actions">
            <button
              :disabled="!canWrite || !isSelectionCurrent || !hasSufficientBalance || allowance === null || requiresApproval"
              @click="$emit('pay')"
            >
              Pay {{ formatAmount(order.amount) }} DEMO
            </button>
          </div>
        </div>

        <div v-if="order.status === ORDER_STATUS.PAID && isMerchant" class="refund-box">
          <p v-if="!isSelectionCurrent" class="error">
            Look up the edited reference before confirming an action.
          </p>
          <p v-if="account && isLocal && balance !== null && !hasSufficientBalance" class="error">
            Insufficient DEMO to refund this order.
          </p>

          <p class="small">
            Refund <strong>{{ formatAmount(order.amount) }} DEMO</strong> to original payer
            <span class="mono wrap">{{ order.payer }}</span>.
          </p>

          <template v-if="allowance === null || requiresApproval">
            <p class="small muted">
              Approve the processor to return DEMO from your account. Approval keeps the order Paid.
            </p>
            <div class="actions">
              <button
                class="light"
                :disabled="!canWrite || !isSelectionCurrent || !hasSufficientBalance || allowance === null"
                @click="$emit('approve-refund')"
              >
                Approve refund spending
              </button>
              <button disabled>
                Refund {{ formatAmount(order.amount) }} DEMO
              </button>
            </div>
          </template>

          <template v-else>
            <p class="small muted">Refund allowance already covers this order.</p>
            <div class="actions">
              <button
                :disabled="!canWrite || !isSelectionCurrent || !hasSufficientBalance"
                @click="$emit('refund')"
              >
                Refund {{ formatAmount(order.amount) }} DEMO
              </button>
            </div>
          </template>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup>
import { ref, computed, watch } from "vue";
import { ORDER_STATUS } from "../chain.js";
import PaymentLink from "./PaymentLink.vue";

const props = defineProps({
  deployment: { type: Object, default: null },
  selected: { type: Object, default: null },
  order: { type: Object, default: null },
  lookupError: { type: String, default: "" },
  actionError: { type: String, default: "" },
  account: { type: String, default: "" },
  isLocal: { type: Boolean, default: false },
  isMerchant: { type: Boolean, default: false },
  canWrite: { type: Boolean, default: false },
  balance: { type: BigInt, default: null },
  allowance: { type: BigInt, default: null },
  hasSufficientBalance: { type: Boolean, default: false },
  requiresApproval: { type: Boolean, default: false },
  formatAmount: { type: Function, required: true },
});

const emit = defineEmits(["lookup", "approve", "pay", "approve-refund", "refund", "clear-error"]);

const inputLabel = ref("");
const statusLabels = ["Not found", "Open", "Paid", "Refunded"];

watch(
  () => props.selected,
  (sel) => {
    if (sel?.label) {
      inputLabel.value = sel.label;
    }
  },
  { immediate: true }
);

const isSelectionCurrent = computed(() => {
  if (!props.selected) return false;
  return props.selected.label === inputLabel.value.trim();
});

function handleLookup() {
  if (!inputLabel.value.trim()) return;
  emit("clear-error");
  emit("lookup", inputLabel.value.trim());
}
</script>
