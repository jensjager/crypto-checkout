<template>
  <details v-if="measurements.length" class="panel">
    <summary>Local test observations</summary>
    <p class="small muted">
      Gas is execution work. Delay is a browser-render observation for a live payment in a visible tab, from receipt discovery to the visible Paid status (excluding wallet confirmation, mining, and polling delay). A dash means no live render timing was recorded.
    </p>

    <table>
      <thead>
        <tr>
          <th>Action</th>
          <th>Order</th>
          <th>Gas used</th>
          <th>Delay</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="m in measurements" :key="m.hash">
          <td>{{ actionLabels[m.action] || m.action }}</td>
          <td>{{ m.label }}</td>
          <td>{{ m.gas }}</td>
          <td>{{ m.ms == null ? "—" : `${m.ms} ms` }}</td>
        </tr>
      </tbody>
    </table>
  </details>
</template>

<script setup>
defineProps({
  measurements: { type: Array, default: () => [] },
  actionLabels: { type: Object, required: true },
});
</script>
