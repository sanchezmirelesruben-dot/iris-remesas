import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { startLocalChain } from '../scripts/ganache.mjs';
import { Remesa, DEMO } from '../src/chain.js';

let server, cfg, pks, pub;
const ZERO = '0x0000000000000000000000000000000000000000';

before(async () => {
  ({ server, cfg, pks, pub } = await startLocalChain(8549));
});
after(() => server.close());

// Like deploying from Remix: a MetaMask account (here a spare key) deploys, the app's operator account runs it.
async function deployFrom(pk, reporter) {
  const chain = { id: cfg.chainId, name: 'Local', nativeCurrency: { name: 'PAS', symbol: 'PAS', decimals: 18 }, rpcUrls: { default: { http: [cfg.rpc] } } };
  const w = createWalletClient({ chain, transport: http(cfg.rpc), account: privateKeyToAccount(pk) });
  const hash = await w.deployContract({ abi: Remesa.abi, bytecode: Remesa.bytecode, args: [cfg.usd, DEMO.referenceRate, reporter] });
  const address = (await pub.waitForTransactionReceipt({ hash })).contractAddress;
  return { w, address };
}

test('the reporter can be another account than the deployer (deploy from Remix, run from the app)', async () => {
  const operator = privateKeyToAccount(cfg.keys.abuelita).address;
  const { w, address } = await deployFrom(pks[6], operator);
  assert.equal(await pub.readContract({ address, abi: Remesa.abi, functionName: 'reporter' }), operator);
  // The deployer is not the reporter: an admin call from it reverts.
  await assert.rejects(pub.simulateContract({ address, abi: Remesa.abi, functionName: 'setReferenceRate', args: [18_000_000n], account: w.account }));
});

test('reporter = 0x0 keeps the old behavior: the deployer is the reporter', async () => {
  const { w, address } = await deployFrom(pks[6], ZERO);
  assert.equal(await pub.readContract({ address, abi: Remesa.abi, functionName: 'reporter' }), w.account.address);
});
