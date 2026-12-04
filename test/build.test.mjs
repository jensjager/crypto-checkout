import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'

let root, manifestPath
const rpc = 'https://rpc.example.test'
const hash = '0x' + 'ab'.repeat(32)
const manifest = {
  chainId: 11155111, deploymentBlock: 4, deploymentBlockHash: hash, deploymentTx: hash,
  deploymentId: '11155111:' + hash, merchantAddress: '0x' + '11'.repeat(20),
  tokenAddress: '0x' + '22'.repeat(20), processorAddress: '0x' + '33'.repeat(20),
}
const originalEndpoint = process.env.VITE_SEPOLIA_RPC_URL
before(async () => {
  root = await mkdtemp(join(tmpdir(), 'checkout-build-'))
  await mkdir(join(root, 'public'))
  await writeFile(join(root, 'index.html'), '<title>Build fixture</title>')
  manifestPath = join(root, 'public/deployment.json')
})
after(async () => {
  if (originalEndpoint === undefined) delete process.env.VITE_SEPOLIA_RPC_URL
  else process.env.VITE_SEPOLIA_RPC_URL = originalEndpoint
  await rm(root, { recursive: true, force: true })
})
async function buildCheckout(endpoint, data, mode = 'sepolia') {
  if (endpoint === undefined) delete process.env.VITE_SEPOLIA_RPC_URL
  else process.env.VITE_SEPOLIA_RPC_URL = endpoint
  if (data === undefined) await rm(manifestPath, { force: true })
  else await writeFile(manifestPath, JSON.stringify(data))
  return build({ root, envDir: root, configFile: resolve('web/vite.config.js'), mode,
    logLevel: 'silent', build: { write: false } })
}

test('Sepolia builds require a public HTTPS RPC URL', async () => {
  for (const endpoint of [undefined, 'invalid', 'http://rpc.example.test', 'https://user:pass@example.test']) {
    await assert.rejects(buildCheckout(endpoint, manifest), /VITE_SEPOLIA_RPC_URL/)
  }
})
test('Sepolia builds reject missing, local and incomplete deployment manifests', async () => {
  await assert.rejects(buildCheckout(rpc), /deployment.json/)
  for (const invalid of [{ chainId: 31337 }, { deploymentTx: undefined }, { processorAddress: 'typo' },
    { deploymentBlockHash: '0x12' }, { deploymentId: 'different' }, { instanceId: 'local' }]) {
    await assert.rejects(buildCheckout(rpc, { ...manifest, ...invalid }), /Invalid Sepolia/)
  }
})
test('A configured Sepolia build and an unconfigured local build both succeed', async () => {
  await buildCheckout(rpc, manifest)
  await buildCheckout(undefined, undefined, 'production')
})
