import { shallowRef, ref, computed } from "vue";
import { openDeployment, readable, same } from "../chain.js";

/**
 * Loads and provides access to deployed contract instances and merchant metadata.
 */
export function useDeployment() {
  const deployment = shallowRef(null);
  const isLoading = ref(false);
  const error = ref("");

  const isReady = computed(() => Boolean(deployment.value));

  function isMerchant(accountAddress) {
    return Boolean(
      deployment.value &&
      accountAddress &&
      same(accountAddress, deployment.value.merchantAddress)
    );
  }

  function formatAmount(amount) {
    if (amount == null || !deployment.value) return "—";
    return readable(amount, deployment.value.decimals);
  }

  function truncateAddress(address) {
    if (!address) return "—";
    return `${address.slice(0, 8)}…${address.slice(-6)}`;
  }

  async function load() {
    if (isLoading.value) return;
    isLoading.value = true;
    error.value = "";

    try {
      deployment.value = await openDeployment();
    } catch (err) {
      error.value = `Checkout unavailable: ${err.reason || err.shortMessage || err.message || "Failed to load contract deployment"}`;
    } finally {
      isLoading.value = false;
    }
  }

  return {
    deployment,
    isLoading,
    isReady,
    error,
    isMerchant,
    formatAmount,
    truncateAddress,
    load,
  };
}
