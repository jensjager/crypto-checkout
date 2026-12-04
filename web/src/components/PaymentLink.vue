<script setup>
import { computed, ref } from "vue";
import { paymentLink } from "../chain.js";

const props = defineProps({
  label: { type: String, required: true },
  deploymentKey: { type: String, required: true },
});

const url = computed(() => paymentLink(window.location.href, props.label, props.deploymentKey));
const copied = ref(false);
const showManualCopy = ref(false);

async function copyLink() {
  try {
    await navigator.clipboard.writeText(url.value);
    copied.value = true;
    showManualCopy.value = false;
  } catch {
    copied.value = false;
    showManualCopy.value = true;
  }
}
</script>

<template>
  <div class="actions">
    <button type="button" class="light" @click="copyLink">Copy payment link</button>
    <span v-if="copied" role="status" class="small">Payment link copied.</span>
    <label v-if="showManualCopy">
      Copy this payment link manually
      <input :value="url" readonly @focus="$event.target.select()" />
    </label>
  </div>
</template>
