import { ref, computed, onMounted, onUnmounted } from "vue";
import { CHAIN_ID, RPC_URL } from "../chain.js";

/**
 * Manages browser wallet (MetaMask) connection, active account, and network state.
 */
export function useWallet() {
  const account = ref("");
  const chainId = ref(null);
  const isConnecting = ref(false);
  const walletError = ref("");

  const isConnected = computed(() => Boolean(account.value));
  const isLocalChain = computed(() => chainId.value === CHAIN_ID);

  function parseError(error) {
    if ([4001, "ACTION_REJECTED"].includes(error.code) || error.info?.error?.code === 4001) {
      return "User rejected the wallet request.";
    }
    return error.reason || error.shortMessage || error.message || "Wallet error";
  }

  async function syncState() {
    if (!window.ethereum) return;

    try {
      const [accounts, chainHex] = await Promise.all([
        window.ethereum.request({ method: "eth_accounts" }),
        window.ethereum.request({ method: "eth_chainId" }),
      ]);

      account.value = accounts[0] || "";
      chainId.value = chainHex ? Number(chainHex) : null;

      if (isLocalChain.value) {
        walletError.value = "";
      }
    } catch (err) {
      walletError.value = parseError(err);
    }
  }

  async function connect() {
    if (!window.ethereum) {
      walletError.value = "MetaMask is not installed. Please open in a browser with a Web3 wallet.";
      return;
    }

    isConnecting.value = true;
    try {
      await window.ethereum.request({ method: "eth_requestAccounts" });
      walletError.value = "";
      await syncState();
    } catch (err) {
      walletError.value = parseError(err);
    } finally {
      isConnecting.value = false;
    }
  }

  async function switchNetwork() {
    if (!window.ethereum) return;

    try {
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0x7a69" }], // 31337 in hex
      });
      walletError.value = "";
      await syncState();
    } catch (err) {
      walletError.value =
        err.code === 4001
          ? "Network switch declined."
          : `Add local network in MetaMask (RPC ${RPC_URL}, chain ID ${CHAIN_ID}, symbol ETH), then switch.`;
    }
  }

  function handleAccountsChanged(accounts) {
    account.value = accounts[0] || "";
    if (isLocalChain.value) {
      walletError.value = "";
    }
  }

  function handleChainChanged(chainHex) {
    chainId.value = chainHex ? Number(chainHex) : null;
    if (isLocalChain.value) {
      walletError.value = "";
    }
  }

  onMounted(() => {
    if (window.ethereum) {
      window.ethereum.on("accountsChanged", handleAccountsChanged);
      window.ethereum.on("chainChanged", handleChainChanged);
      void syncState();
    }
  });

  onUnmounted(() => {
    if (window.ethereum) {
      window.ethereum.removeListener("accountsChanged", handleAccountsChanged);
      window.ethereum.removeListener("chainChanged", handleChainChanged);
    }
  });

  return {
    account,
    chainId,
    isConnecting,
    isConnected,
    isLocalChain,
    walletError,
    connect,
    switchNetwork,
    syncState,
  };
}
