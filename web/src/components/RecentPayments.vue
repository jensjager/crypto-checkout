<template>
  <section class="panel">
    <div class="row">
      <h2>Recent payments</h2>
      <button class="light" @click="$emit('refresh')">Refresh</button>
    </div>
    <p class="small muted">
      Up to 10 confirmed payments on this deployment, including refund status.
    </p>

    <p v-if="historyError" class="error">{{ historyError }}</p>
    <p v-else-if="!history.length">No payments found.</p>

    <ul v-else class="history">
      <li v-for="e in history" :key="e.paymentHash">
        <strong>{{ formatAmount(e.amount) }} DEMO</strong> from {{ truncateAddress(e.payer) }}
        <span v-if="e.refunded" class="status">Refunded</span>
        <br />
        <span class="small mono wrap">
          Order {{ e.id }}<br />
          Payment tx {{ e.paymentHash }}
          <template v-if="e.refunded && e.refundHash"><br />Refund tx {{ e.refundHash }}</template>
        </span>
      </li>
    </ul>
  </section>
</template>

<script setup>
defineProps({
  history: { type: Array, default: () => [] },
  historyError: { type: String, default: "" },
  formatAmount: { type: Function, required: true },
  truncateAddress: { type: Function, required: true },
});

defineEmits(["refresh"]);
</script>
