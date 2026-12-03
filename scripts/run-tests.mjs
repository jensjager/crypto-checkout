// Each test run gets a private Hardhat node, separate from the checkout demo.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const hardhatPackage = resolve(root, "node_modules/hardhat/package.json");
const { bin } = JSON.parse(await readFile(hardhatPackage, "utf8"));
const hardhatCli = resolve(dirname(hardhatPackage), typeof bin === "string" ? bin : bin.hardhat);
const host = "127.0.0.1";

async function findFreePort() {
  const server = createServer();
  server.listen(0, host);
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });
  return port;
}

const port = await findFreePort();
const rpcUrl = `http://${host}:${port}`;
// Hardhat's startup banner contains its development account keys.
const nodeProcess = spawn(process.execPath, [hardhatCli, "node", "--hostname", host, "--port", String(port)], {
  cwd: root,
  stdio: "ignore",
});
let startupError;
let testProcess;
nodeProcess.once("error", error => { startupError = error; });

async function waitForNode() {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (startupError) throw startupError;
    if (nodeProcess.exitCode !== null || nodeProcess.signalCode !== null) {
      throw new Error("The test node exited. Run npm run chain to see Hardhat's diagnostic.");
    }
    try {
      const response = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hardhat_metadata", params: [] }),
        signal: AbortSignal.timeout(600),
      });
      if ((await response.json()).result?.instanceId) return;
    } catch {
      // The port can open before the node accepts RPC calls.
    }
    await delay(200);
  }
  throw new Error("The local test node did not become ready.");
}

function stop() {
  testProcess?.kill();
  nodeProcess.kill();
}

process.once("exit", stop);
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  process.once(signal, () => process.exit(code));
}

try {
  await waitForNode();
  const evidence = resolve(root, "evidence");
  await mkdir(evidence, { recursive: true });
  const tests = ["test/payment.test.mjs", "test/frontend.test.mjs", "test/payment-link.test.mjs", "test/history.test.mjs", "test/build.test.mjs"];
  testProcess = spawn(process.execPath, ["--test", "--test-concurrency=1", ...tests], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      CHECKOUT_RPC_URL: rpcUrl,
      CHECKOUT_GAS_REPORT: resolve(evidence, "contract-gas.json"),
    },
  });
  const [exitCode] = await once(testProcess, "exit");
  process.exitCode = exitCode ?? 1;
} finally {
  process.removeListener("exit", stop);
  stop();
}
