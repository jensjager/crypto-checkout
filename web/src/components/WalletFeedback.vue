<template>
  <section v-if="pending || feedbackMessage" class="panel feedback" aria-live="polite">
    <h2>Wallet action</h2>
    <p v-if="pending">
      <strong>Pending:</strong> {{ actionLabels[pending.kind] || pending.kind }}
      <template v-if="pending.label"> · {{ pending.label }}</template>
      <template v-if="pending.owner"> · <span class="mono">{{ truncateAddress(pending.owner) }}</span></template>
    </p>
    <p v-if="pending" class="mono wrap small">{{ pending.hash }}</p>
    <p v-if="pending && !isLocal" class="small error">
      Switch back to {{ NETWORK }} to finish checking this transaction.
    </p>
    <p v-if="feedbackMessage" :class="feedbackType">
      <template v-if="feedbackAccount">{{ truncateAddress(feedbackAccount) }} · </template>{{ feedbackMessage }}
    </p>
  </section>
</template>

<script setup>
import { NETWORK } from "../chain.js";
defineProps({
  pending: { type: Object, default: null },
  feedbackMessage: { type: String, default: "" },
  feedbackType: { type: String, default: "neutral" },
  feedbackAccount: { type: String, default: "" },
  isLocal: { type: Boolean, default: false },
  actionLabels: { type: Object, required: true },
  truncateAddress: { type: Function, required: true },
});
</script>
