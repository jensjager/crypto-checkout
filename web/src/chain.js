import { Contract, Interface, JsonRpcProvider, MaxUint256, formatUnits, getAddress, id, parseUnits } from "ethers";

const shared = import.meta.env?.MODE === "sepolia";
export const CHAIN_ID = shared ? 11155111 : 31337;
export const NETWORK = shared ? "Sepolia" : "Local Hardhat";
export const RPC_URL = shared ? import.meta.env.VITE_SEPOLIA_RPC_URL : "http://127.0.0.1:8545";
export const ORDER_STATUS = {
  NONE: 0,
  OPEN: 1,
  PAID: 2,
  REFUNDED: 3,
};

const processABI = [
  "function merchant() view returns (address)",
  "function token() view returns (address)",
  "function createRequest(bytes32 id,uint256 amount)",
  "function pay(bytes32 id)",
  "function refund(bytes32 id)",
  "function getRequest(bytes32 id) view returns (uint256 amount,address payer,uint8 status)",
  "event RequestCreated(bytes32 indexed id,uint256 amount)",
  "event PaymentRecorded(bytes32 indexed id,address indexed payer,uint256 amount)",
  "event RefundRecorded(bytes32 indexed id,address indexed payer,uint256 amount)",
];
const tokenABI = [
  "function decimals() view returns (uint8)",
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner,address spender) view returns (uint256)",
  "function approve(address spender,uint256 amount) returns (bool)",
  "event Approval(address indexed owner,address indexed spender,uint256 value)",
];
const processEvents = new Interface(processABI);
const tokenEvents = new Interface(tokenABI);
export const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

export function isWalletRejection(error) {
  return error.code === 4001 || error.code === "ACTION_REJECTED" || error.info?.error?.code === 4001;
}

// The browser hashes the reference before sending it to the processor.
export function orderId(label) {
  const text = label.trim();
  if (!text) throw new Error("Enter an order reference.");
  return id(text);
}

// The deployment key includes the processor address and the deployment identity.
// A node restart can reuse the same address, so the address alone is insufficient.
export function paymentLink(pageUrl, label, deploymentKey) {
  const url = new URL(pageUrl);
  url.search = "";
  url.hash = "";
  url.searchParams.set("order", label.trim());
  url.searchParams.set("deployment", id(deploymentKey));
  return url.href;
}

export function linkedOrder(pageUrl, deploymentKey) {
  const params = new URL(pageUrl).searchParams;
  if (!params.has("order") && !params.has("deployment")) return null;

  const labels = params.getAll("order");
  const deployments = params.getAll("deployment");
  if (labels.length !== 1 || !labels[0].trim() || deployments.length !== 1 || !deployments[0]) {
    throw new Error("This payment link is incomplete or ambiguous. Ask the merchant for a fresh link.");
  }
  if (deployments[0] !== id(deploymentKey)) {
    throw new Error("This payment link belongs to a different deployment. Ask the merchant for a fresh link.");
  }
  return labels[0].trim();
}

export function readAmount(input, decimals) {
  const text = input.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error("Enter a positive DEMO amount, for example 1.5.");
  if ((text.split(".")[1]?.length || 0) > decimals) throw new Error(`Use at most ${decimals} decimal places.`);
  const value = parseUnits(text, decimals);
  if (value <= 0n || value > MaxUint256) throw new Error("Enter a positive amount within the token range.");
  return value;
}

export const readable = (value, decimals) => formatUnits(value, decimals).replace(/\.0$/, "");

export async function openDeployment() {
  const response = await fetch(new URL("deployment.json", document.baseURI), { cache: "no-store" });
  if (!response.ok || !response.headers.get("content-type")?.includes("json"))
    throw new Error("No local deployment found. Start the local node and run the deployment script, then retry.");
  const cfg = await response.json();
  if (Number(cfg.chainId) !== CHAIN_ID || !Number.isSafeInteger(cfg.deploymentBlock) || cfg.deploymentBlock < 0)
    throw new Error("The deployment file does not describe the configured test network.");
  const processorAddress = getAddress(cfg.processorAddress);
  const tokenAddress = getAddress(cfg.tokenAddress);
  const merchantAddress = getAddress(cfg.merchantAddress);
  const rpc = new JsonRpcProvider(RPC_URL, CHAIN_ID, { cacheTimeout: -1, batchMaxCount: 1 });
  try {
    const processor = new Contract(processorAddress, processABI, rpc);
    const token = new Contract(tokenAddress, tokenABI, rpc);
    const [network, block, merchant, acceptedToken, decimals] = await Promise.all([
      rpc.getNetwork(), rpc.getBlock(cfg.deploymentBlock), processor.merchant(), processor.token(), token.decimals(),
    ]);
    if (Number(network.chainId) !== CHAIN_ID || !block?.hash || !same(merchant, merchantAddress) || !same(acceptedToken, tokenAddress))
      throw new Error("The deployment file does not match the local contracts. Redeploy and refresh.");
    if (shared) {
      if (!same(cfg.deploymentBlockHash, block.hash)) throw Error("Unexpected deployment block.");
      const receipt = await rpc.getTransactionReceipt(cfg.deploymentTx);
      if (receipt?.status !== 1 || !same(receipt.contractAddress, processorAddress) || !same(receipt.blockHash, block.hash)) {
        throw Error("Unexpected processor deployment receipt.");
      }
    }
    if (cfg.instanceId && (await rpc.send("hardhat_metadata", [])).instanceId !== cfg.instanceId)
      throw new Error("The local node has restarted. Redeploy before using the checkout.");
    return {
      rpc, processor, token, merchantAddress, processorAddress, tokenAddress,
      deploymentBlock: cfg.deploymentBlock,
      deploymentHash: block.hash,
      instanceId: cfg.instanceId,
      decimals: Number(decimals),
      key: "demo.checkout/" + processorAddress + "/" + (cfg.deploymentId || block.hash),
    };
  } catch (error) {
    rpc.destroy();
    throw error;
  }
}

export function isCompleteSubmission(tx) {
  if (!tx || !tx.kind || !tx.hash || !tx.owner || !tx.amount) return false;
  if (!["create", "approve", "pay", "refund"].includes(tx.kind)) return false;
  if (tx.kind !== "approve" && !tx.id) return false;
  if (tx.kind === "refund" && !tx.payer) return false;
  try {
    return BigInt(tx.amount) > 0n;
  } catch {
    return false;
  }
}

// A valid receipt belongs to this deployment, this action, and this order or allowance.
// Incomplete action metadata never verifies a receipt.
export function matchingReceipt(d, action, receipt) {
  if (!d || !receipt || !isCompleteSubmission(action)) return false;
  if (action.kind === "refund" && !same(action.owner, d.merchantAddress)) return false;

  const amount = BigInt(action.amount);
  const isApproval = action.kind === "approve";
  const destination = isApproval ? d.tokenAddress : d.processorAddress;
  if (receipt.status !== 1 || !same(receipt.hash, action.hash) ||
      !same(receipt.from, action.owner) || !same(receipt.to, destination)) return false;

  const iface = isApproval ? tokenEvents : processEvents;
  return receipt.logs.some(log => {
    if (!same(log.address, destination)) return false;
    let event;
    try {
      event = iface.parseLog(log);
    } catch {
      return false;
    }
    if (!event) return false;

    const args = event.args;
    if (isApproval) {
      return event.name === "Approval" && same(args.owner, action.owner) &&
        same(args.spender, d.processorAddress) && args.value === amount;
    }

    if (args.id !== action.id || args.amount !== amount) return false;
    switch (action.kind) {
      case "create":
        return event.name === "RequestCreated";
      case "pay":
        return event.name === "PaymentRecorded" && same(args.payer, action.owner);
      case "refund":
        return event.name === "RefundRecorded" && same(args.payer, action.payer);
      default:
        return false;
    }
  });
}
