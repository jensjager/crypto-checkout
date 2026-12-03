<template>
  <section class="panel wallet">
    <div>
      <h2>Your wallet</h2>
      <p v-if="account" class="muted">
        <strong>{{ isMerchant ? "Merchant" : "Customer" }}</strong> ·
        <span class="mono wrap">{{ account }}</span>
      </p>
      <p v-else class="muted">
        Connect a test account in MetaMask to make changes.
      </p>
      <p v-if="account && isLocal" class="small">
        Chain {{ chainId }} · Balance: {{ formatAmount(balance) }} DEMO
      </p>
    </div>

    <div class="wallet-actions">
      <button v-if="!account" @click="$emit('connect')">Connect wallet</button>
      <button v-else-if="!isLocal" @click="$emit('switch-network')">Switch network</button>
      <button v-else class="light" @click="$emit('refresh')">Refresh wallet</button>
    </div>

    <p v-if="account && !isLocal" class="full error">
      Wrong network ({{ chainId }}). Select {{ NETWORK }} to send a transaction.
    </p>
    <p v-if="walletError" class="full" role="status">
      {{ walletError }}
    </p>
  </section>
</template>

<script setup>
import { NETWORK } from "../chain.js";
defineProps({
  account: { type: String, default: "" },
  chainId: { type: Number, default: null },
  balance: { type: BigInt, default: null },
  isLocal: { type: Boolean, default: false },
  isMerchant: { type: Boolean, default: false },
  walletError: { type: String, default: "" },
  formatAmount: { type: Function, required: true },
});

defineEmits(["connect", "switch-network", "refresh"]);
</script>
