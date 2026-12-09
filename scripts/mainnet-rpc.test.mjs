import test from 'node:test';
import assert from 'node:assert/strict';
import {createPublicClient, decodeFunctionData, encodeFunctionResult, parseAbi, toHex} from 'viem';
import {mainnet} from 'viem/chains';
import {mainnetTransport, PUBLIC_MAINNET_RPC} from '../shared/mainnet-rpc.mjs';
import {readResearchCredentials} from '../server/research-native-authority.mjs';
import {chainFixture, wallet} from '../tests/fixtures/research-native.mjs';
import membershipAbi from '../src/lib/constants/membership.abi.json' with {type: 'json'};
import credentialsAbi from '../src/lib/constants/credentials.abi.json' with {type: 'json'};

const primary = 'https://configured-provider.invalid';
const json = value => new Response(JSON.stringify(value), {headers: {'content-type': 'application/json'}});
function client(fetchFn, options = {}) {
  return createPublicClient({chain: mainnet, transport: mainnetTransport(primary, {batch: false, fetchFn: (url, init) => fetchFn(String(url).replace(/\/$/, ''), init), ...options})});
}
for (const failure of ['http quota', 'rpc quota', 'timeout', 'network']) {
  test(`${failure} switches from unavailable public mainnet to the configured provider and observes cooldown`, async () => {
    const calls = [];
    const reader = client(async (url, init) => {
      calls.push(url);
      if (url === PUBLIC_MAINNET_RPC) {
        if (failure === 'http quota') return new Response('Quota exhausted', {status: 429});
        if (failure === 'rpc quota') return json({jsonrpc: '2.0', id: JSON.parse(init.body).id, error: {code: -32005, message: 'Limit exceeded'}});
        if (failure === 'network') throw new TypeError('Connection failed');
        return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), {once: true}));
      }
      return json({jsonrpc: '2.0', id: JSON.parse(init.body).id, result: '0x1'});
    }, {timeout: 20});
    assert.equal(await reader.getChainId(), 1);
    assert.equal(await reader.getChainId(), 1);
    assert.deepEqual(calls, [PUBLIC_MAINNET_RPC, primary, primary]);
  });
}
test('healthy public reads make zero configured-provider calls', async () => {
  const calls = [];
  assert.equal(await client(async (url, init) => {
    calls.push(url);
    return json({jsonrpc: '2.0', id: JSON.parse(init.body).id, result: '0x1'});
  }).getChainId(), 1);
  assert.deepEqual(calls, [PUBLIC_MAINNET_RPC]);
});
test('all providers unavailable rejects after one attempt per endpoint', async () => {
  const calls = [];
  await assert.rejects(client(async url => {calls.push(url); return new Response('Unavailable', {status: 503});}).getChainId());
  assert.deepEqual(calls, [PUBLIC_MAINNET_RPC, primary]);
});
test('contract reverts do not retry against another provider', async () => {
  const calls = [];
  await assert.rejects(client(async (url, init) => {
    calls.push(url);
    return json({jsonrpc: '2.0', id: JSON.parse(init.body).id, error: {code: 3, message: 'execution reverted'}});
  }).request({method: 'eth_call', params: [{to: wallet, data: '0x'}, 'latest']}));
  assert.deepEqual(calls, [PUBLIC_MAINNET_RPC]);
});
for (const error of [
  {code: 3, message: 'Transaction failed'},
  {code: -32000, message: 'Custom contract error', data: '0x08c379a0'},
  {code: -32005, message: 'Transaction failed', data: '0x08c379a0'},
  {code: -32000, message: 'Custom contract error', data: {data: '0x08c379a0'}},
]) {
  test(`generic RPC revert stays terminal ${JSON.stringify(error)}`, async () => {
    const calls = [];
    await assert.rejects(client(async (url, init) => {
      calls.push(url);
      return json({jsonrpc: '2.0', id: JSON.parse(init.body).id, error});
    }).request({method: 'eth_call', params: [{to: wallet, data: '0x'}, 'latest']}));
    assert.deepEqual(calls, [PUBLIC_MAINNET_RPC]);
  });
}
test('a quota JSON-RPC envelope still recovers after HTTP status decoding', async () => {
  const calls = [];
  const reader = client(async (url, init) => {
    calls.push(url);
    const request = JSON.parse(init.body);
    if (url === PUBLIC_MAINNET_RPC) return new Response(JSON.stringify({jsonrpc: '2.0', id: request.id, error: {code: -32000, message: 'Monthly capacity limit exceeded'}}), {status: 429, headers: {'content-type': 'application/json'}});
    return json({jsonrpc: '2.0', id: request.id, result: '0x1'});
  });
  assert.equal(await reader.getChainId(), 1);
  assert.equal(await reader.getChainId(), 1);
  assert.deepEqual(calls, [PUBLIC_MAINNET_RPC, primary, primary]);
});
test('cancelled reads never contact either provider', async () => {
  const controller = new AbortController(); controller.abort();
  let calls = 0;
  await assert.rejects(client(async () => {calls++; return json({result: '0x1'});}, {fetchOptions: {signal: controller.signal}}).getChainId());
  assert.equal(calls, 0);
});
test('a caller cancellation signal preserves the per-provider timeout and fallback budget', async () => {
  const calls = [], controller = new AbortController();
  const reader = client(async (url, init) => {
    calls.push(url);
    if (url === PUBLIC_MAINNET_RPC) return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), {once: true}));
    return json({jsonrpc: '2.0', id: JSON.parse(init.body).id, result: '0x1'});
  }, {timeout: 20, fetchOptions: {signal: controller.signal}});
  assert.equal(await reader.getChainId(), 1);
  assert.equal(controller.signal.aborted, false);
  assert.deepEqual(calls, [PUBLIC_MAINNET_RPC, primary]);
});
test('cancellation during a stalled request prevents contacting the fallback', async () => {
  const calls = [], controller = new AbortController();
  const reader = client(async (url, init) => {
    calls.push(url);
    controller.abort();
    assert.equal(init.signal.aborted, true);
    throw init.signal.reason;
  }, {fetchOptions: {signal: controller.signal}});
  await assert.rejects(reader.getChainId());
  assert.deepEqual(calls, [PUBLIC_MAINNET_RPC]);
});
test('public default is deduplicated and public reads resume after cooldown', async () => {
  const calls = [];
  const now = Date.now;
  let clock = now();
  Date.now = () => clock;
  try {
    const reader = client(async (url, init) => {
      calls.push(url);
      if (calls.length === 1) return new Response('Quota exhausted', {status: 429});
      return json({jsonrpc: '2.0', id: JSON.parse(init.body).id, result: '0x1'});
    });
    await reader.getChainId(); clock += 60_001; await reader.getChainId();
    assert.deepEqual(calls, [PUBLIC_MAINNET_RPC, primary, PUBLIC_MAINNET_RPC]);
    let defaults = 0;
    const transport = mainnetTransport(PUBLIC_MAINNET_RPC, {batch: false, fetchFn: async () => {defaults++; return new Response('Unavailable', {status: 503});}});
    await assert.rejects(createPublicClient({chain: mainnet, transport}).getChainId());
    assert.equal(defaults, 1);
  } finally {Date.now = now;}
});

// Exercise native authority through real Viem decoding and the fallback transport.
// All chain data comes from the existing negative-authority fixtures, never a live wallet.
for (const scenario of [{healthyPublic: true}, {}, {revoked: true}, {parentExpired: true}, {badCode: true}, {stale: true}, {chain: 8453}, {reorg: true, midway: true}]) {
  test(`native authority on public failure preserves validity checks ${JSON.stringify(scenario)}`, async () => {
    const fixture = chainFixture(scenario);
    const adminAbi = parseAbi(['function owner() view returns(address)', 'function rootAuthority() view returns(address)', 'function researchAuthority() view returns(address)']);
    const abi = [...membershipAbi, ...credentialsAbi, ...adminAbi];
    const seen = [];
    const rpc = client(async (url, init) => {
      seen.push(url);
      if (!scenario.healthyPublic && url === PUBLIC_MAINNET_RPC && (!scenario.midway || seen.filter(endpoint => endpoint === PUBLIC_MAINNET_RPC).length > 2)) return new Response('Quota exhausted', {status: 429});
      const request = JSON.parse(init.body), params = request.params || [];
      let result;
      switch (request.method) {
        case 'eth_chainId': result = toHex(await fixture.client.getChainId()); break;
        case 'eth_getCode': result = await fixture.client.getCode(); break;
        case 'eth_getStorageAt': result = await fixture.client.getStorageAt({address: params[0], slot: params[1]}); break;
        case 'eth_getBlockByNumber': {
          const tag = params[0];
          const block = await fixture.client.getBlock(tag.startsWith('0x') ? {blockNumber: BigInt(tag)} : {blockTag: tag});
          result = {...block, number: toHex(block.number), timestamp: toHex(block.timestamp)}; break;
        }
        case 'eth_call': {
          const {functionName, args} = decodeFunctionData({abi, data: params[0].data});
          const value = await fixture.client.readContract({address: params[0].to, functionName, args, blockNumber: BigInt(params[1])});
          result = encodeFunctionResult({abi, functionName, result: value}); break;
        }
        default: throw Error(`Unexpected RPC method ${request.method}`);
      }
      return json({jsonrpc: '2.0', id: request.id, result});
    });
    const proof = await readResearchCredentials(wallet, {...fixture, client: rpc});
    if (Object.keys(scenario).length === 0 || scenario.healthyPublic) {
      assert.equal(proof.status, 'current'); assert(proof.actions.includes('research.credentials.assign'));
    } else assert.deepEqual(proof.actions, []);
    assert(seen.includes(PUBLIC_MAINNET_RPC));
    if (scenario.healthyPublic) assert(!seen.includes(primary), 'healthy full proof must not use configured RPC');
    else {
      assert(seen.includes(primary));
      assert(seen.filter(url => url === PUBLIC_MAINNET_RPC).length <= (scenario.midway ? 3 : 2));
    }
  });
}

for (const error of [
  {code: -32602, message: 'Invalid params'},
  {code: -32000, message: 'Unknown error'},
  {code: -32601, message: 'Method not found'},
]) {
  test(`deterministic or unknown public error cannot trigger configured reads ${error.code}`, async () => {
    const calls = [];
    await assert.rejects(client(async (url, init) => {
      calls.push(url);
      return json({jsonrpc: '2.0', id: JSON.parse(init.body).id, error});
    }).getChainId());
    assert.deepEqual(calls, [PUBLIC_MAINNET_RPC]);
  });
}
test('malformed public JSON cannot trigger configured reads', async () => {
  const calls = [];
  await assert.rejects(client(async url => {calls.push(url); return new Response('{broken');}).getChainId());
  assert.deepEqual(calls, [PUBLIC_MAINNET_RPC]);
});
test('a zero public balance is a successful result, never a fallback reason', async () => {
  const calls = [];
  const balance = await client(async (url, init) => {
    calls.push(url);
    return json({jsonrpc: '2.0', id: JSON.parse(init.body).id, result: '0x0'});
  }).getBalance({address: wallet});
  assert.equal(balance, 0n);
  assert.deepEqual(calls, [PUBLIC_MAINNET_RPC]);
});
for (const method of ['eth_getTransactionCount', 'eth_estimateGas', 'eth_gasPrice', 'eth_sendRawTransaction', 'eth_newFilter', 'eth_getFilterChanges', 'provider_customMethod']) {
  test(`${method} retains configured-first routing`, async () => {
    const calls = [];
    await client(async (url, init) => {
      calls.push(url);
      return json({jsonrpc: '2.0', id: JSON.parse(init.body).id, result: '0x1'});
    }).request({method, params: []});
    assert.deepEqual(calls, [primary]);
  });
}

for (const status of [400, 401, 403]) {
  test(`HTTP ${status} is terminal for public reads`, async () => {
    const calls = [];
    await assert.rejects(client(async url => {calls.push(url); return new Response('Rejected', {status});}).getChainId());
    assert.deepEqual(calls, [PUBLIC_MAINNET_RPC]);
  });
}

test('an aborted wallet proof cannot cancel a different wallet proof in the HTTP batch queue', async () => {
  const previous = new AbortController(), current = new AbortController();
  const seen = [];
  const oldReader = client(async (url, init) => {
    seen.push({scope: 'previous', url});
    previous.abort();
    throw previous.signal.reason;
  }, {batch: {wait: 5}, fetchOptions: {signal: previous.signal}});
  const newReader = client(async (url, init) => {
    seen.push({scope: 'current', url});
    assert.equal(init.signal.aborted, false);
    const body = JSON.parse(init.body);
    const respond = request => ({jsonrpc: '2.0', id: request.id, result: '0x1'});
    return json(Array.isArray(body) ? body.map(respond) : respond(body));
  }, {batch: {wait: 5}, fetchOptions: {signal: current.signal}});
  const [oldProof, newProof] = await Promise.allSettled([oldReader.getChainId(), newReader.getChainId()]);
  assert.equal(oldProof.status, 'rejected');
  assert.equal(newProof.status, 'fulfilled', 'fresh proof must use its own cancellation scope');
  assert.equal(newProof.value, 1);
  assert.equal(current.signal.aborted, false);
  assert.deepEqual(seen, [{scope: 'previous', url: PUBLIC_MAINNET_RPC}, {scope: 'current', url: PUBLIC_MAINNET_RPC}]);
});
