<template>
  <section class="panel">
    <h2>Create a request</h2>
    <form @submit.prevent="handleSubmit">
      <label>
        Order reference
        <input
          v-model="label"
          placeholder="e.g. COURSE-001"
          required
          @input="$emit('clear-error')"
        />
      </label>
      <label>
        Amount in DEMO
        <input
          v-model="amount"
          inputmode="decimal"
          placeholder="1.5"
          required
          @input="$emit('clear-error')"
        />
      </label>
      <button :disabled="!canWrite" type="submit">Create request</button>
    </form>
    <p v-if="validationError" class="error small" role="status">{{ validationError }}</p>
  </section>
</template>

<script setup>
import { ref } from "vue";

defineProps({
  canWrite: { type: Boolean, default: false },
  validationError: { type: String, default: "" },
});

const emit = defineEmits(["create", "clear-error"]);

const label = ref("");
const amount = ref("");

function handleSubmit() {
  if (!label.value.trim() || !amount.value.trim()) return;
  emit("create", {
    label: label.value.trim(),
    amount: amount.value.trim(),
  });
}
</script>
