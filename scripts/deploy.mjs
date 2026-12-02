import { readFile, mkdir, writeFile } from "node:fs/promises";
import { ethers } from "ethers";

// Development deployment only. The local node signs as its prefunded account.
const rpc = new ethers.JsonRpcProvider("http://127.0.0.1:8545");
async function artifact(name) {
  const file = new URL(`../artifacts/contracts/${name}.sol/${name}.json`, import.meta.url);
  return JSON.parse(await readFile(file, "utf8"));
}
async function main() {
  const args = process.argv.slice(2);
  if (![0, 2].includes(args.length)) throw Error("Supply both public addresses (merchant, then customer), or neither.");
  if (args.some(a => !ethers.isAddress(a) || ethers.getAddress(a) === ethers.ZeroAddress)) {
    throw Error("Expected public Ethereum addresses, not wallet secrets or account names.");
  }
  const chain = await rpc.getNetwork();
  if (chain.chainId !== 31337n) throw Error("Expected local development chain 31337.");
  const { instanceId } = await rpc.send("hardhat_metadata", []);
  if (!instanceId) throw Error("Start this project's local Hardhat node first.");
  const deployer = await rpc.getSigner(0);
  const from = await deployer.getAddress();
  const merchantAddress = args.length ? ethers.getAddress(args[0]) : from;
  const customerAddress = args.length ? ethers.getAddress(args[1]) : await (await rpc.getSigner(1)).getAddress();
  if (customerAddress === merchantAddress) throw Error("Use different accounts for merchant and customer.");
  // For wallet demos, fund the selected public addresses on the simulator only.
  for (const address of [merchantAddress, customerAddress]) {
    if (await rpc.getBalance(address) < ethers.parseEther("1")) {
      await (await deployer.sendTransaction({ to: address, value: ethers.parseEther("1") })).wait();
    }
  }
  const t = await artifact("DemoToken");
  const token = await new ethers.ContractFactory(t.abi, t.bytecode, deployer)
    .deploy(customerAddress, ethers.parseUnits("20", 18));
  await token.waitForDeployment();
  const p = await artifact("PaymentProcessor");
  const proc = await new ethers.ContractFactory(p.abi, p.bytecode, deployer)
    .deploy(await token.getAddress(), merchantAddress);
  const receipt = await proc.deploymentTransaction().wait();
  const manifest = {
    chainId: Number(chain.chainId), tokenAddress: await token.getAddress(), processorAddress: await proc.getAddress(),
    merchantAddress, customerAddress, deploymentBlock: receipt.blockNumber,
    instanceId, deploymentId: instanceId + ":" + receipt.hash
  };
  const dir = new URL("../web/public/", import.meta.url);
  await mkdir(dir, { recursive: true });
  await writeFile(new URL("deployment.json", dir), JSON.stringify(manifest, null, 2) + "\n");
  console.log("Local checkout deployed. Customer starts with 20 DEMO, merchant with 0 DEMO.");
  console.log("Merchant:", merchantAddress, "\nCustomer:", customerAddress);
  console.log("Token:", manifest.tokenAddress, "\nPayment contract:", manifest.processorAddress);
}
try { await main(); } catch (e) {
  console.error(e.shortMessage || e.message); process.exitCode = 1;
} finally { rpc.destroy(); }
