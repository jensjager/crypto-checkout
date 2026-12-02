// Tests use their own short-lived Hardhat node, separate from the browser demo.
import { spawn } from "node:child_process";
import { readFile, mkdir } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
const root = fileURLToPath(new URL("../", import.meta.url));
const file = resolve(root, "node_modules/hardhat/package.json");
const pkg = JSON.parse(await readFile(file, "utf8"));
const bin = resolve(dirname(file), typeof pkg.bin === "string" ? pkg.bin : pkg.bin.hardhat);
const port = await new Promise((ok, fail) => {
  const server = createServer();
  server.once("error",fail).listen(0,"127.0.0.1",() => {
    const {port} = server.address(); server.close(err => err ? fail(err) : ok(port));
  });
});
const rpc = "http://127.0.0.1:" + port;
// Never forward the development node's startup banner (it contains test account keys).
const child = spawn(process.execPath,[bin,"node","--hostname","127.0.0.1","--port",String(port)],{cwd:root,stdio:["ignore","ignore","pipe"]});
let bootError, exit, runner;
child.on("error",e=>{bootError=e;});
child.on("exit",(code,signal)=>{exit = String(code ?? signal);});
child.stderr.resume();
function stop() { runner?.kill(); if (child.exitCode === null && child.signalCode === null) child.kill(); }
process.once("exit",stop);
for (const [signal, code] of [["SIGINT",130],["SIGTERM",143]]) process.once(signal,()=>{stop();process.exit(code);});
try {
  let ready = false;
  for(let i=0;i<100;i++) {
    if(bootError || exit !== undefined) throw Error(bootError?.message || "The test node exited. Run npm run chain to see Hardhat's diagnostic.");
    try {
      const resp = await fetch(rpc, {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"hardhat_metadata",params:[]}),signal:AbortSignal.timeout(600)});
      if ((await resp.json()).result?.instanceId) { ready=true; break; }
    } catch { /* startup may take a few seconds */ }
    await delay(200);
  }
  if(!ready) throw Error("The local test node did not become ready.");
  const evidence = resolve(root,"evidence");
  await mkdir(evidence,{recursive:true});
  runner=spawn(process.execPath,["--test","--test-concurrency=1","test/payment.test.mjs","test/frontend.test.mjs","test/payment-link.test.mjs"],{
    cwd:root,stdio:"inherit",
    env:{...process.env,CHECKOUT_RPC_URL:rpc,CHECKOUT_GAS_REPORT:resolve(evidence,"contract-gas.json")}
  });
  process.exitCode = await new Promise((ok,fail)=>{runner.once("error",fail);runner.once("exit",code=>ok(code??1));});
} finally { stop(); }
