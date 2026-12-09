import {BaseError, ExecutionRevertedError, HttpRequestError, LimitExceededRpcError, TimeoutError, fallback, http} from 'viem';

export const PUBLIC_MAINNET_RPC = 'https://ethereum-rpc.publicnode.com';
const transientFailure = Symbol('mainnet-provider-unavailable');
const equivalentReads = new Set([
  'eth_chainId', 'net_version', 'eth_blockNumber', 'eth_getBlockByNumber', 'eth_getBlockByHash',
  'eth_call', 'eth_getCode', 'eth_getStorageAt', 'eth_getBalance',
  'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getLogs',
]);

function temporarilyUnavailable(error) {
  if (!(error instanceof BaseError) || error.walk(cause => cause instanceof SyntaxError)) return false;
  return Boolean(error.walk(cause =>
    cause instanceof TimeoutError || cause instanceof LimitExceededRpcError ||
    cause instanceof HttpRequestError && (cause.status === undefined || [408, 425, 429].includes(cause.status) || cause.status >= 500) ||
    [-32002, -32603].includes(cause?.code) || cause?.code === -32000 &&
    /monthly capacity limit|capacity limit exceeded|rate limit exceeded|quota exceeded|throughput limit exceeded|compute units exceeded/i.test(cause.details || cause.message || '')));
}

/** Public-first equivalent reads. Only provider failures are cached, never chain evidence. */
export function mainnetTransport(configuredUrl, options = {}) {
  const timeout = options.timeout ?? 2500;
  const configured = configuredUrl?.trim();
  const urls = [PUBLIC_MAINNET_RPC];
  if (configured && configured !== PUBLIC_MAINNET_RPC && configured !== `${PUBLIC_MAINNET_RPC}/`) urls.push(configured);
  const transports = urls.map(url => {
    let unavailableUntil = 0;
    const transport = http(url, {
      batch: true, ...options, timeout, retryCount: 0,
      // Viem uses caller cancellation instead of its timeout signal. Compose
      // them per fetch so a stalled provider cannot consume the whole read budget.
      fetchFn(url, init) {
        const deadline = AbortSignal.timeout(timeout);
        const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
        return (options.fetchFn ?? fetch)(url, {...init, signal});
      },
      async onFetchResponse(response) {
        await options.onFetchResponse?.(response);
      },
    });
    return parameters => {
      const configured = transport({...parameters, timeout});
      return {
        ...configured,
        async request(args, requestOptions) {
          options.fetchOptions?.signal?.throwIfAborted();
          if (Date.now() < unavailableUntil) throw Object.assign(new Error('Ethereum provider temporarily unavailable'), {[transientFailure]: true});
          try {
            // Viem partitions HTTP batches by the request signal, not the
            // transport fetch signal. Keep old and current wallet proofs apart.
            return await configured.request(args, {
              ...requestOptions,
              signal: requestOptions?.signal ?? options.fetchOptions?.signal,
            });
          } catch (error) {
            options.fetchOptions?.signal?.throwIfAborted();
            const reverted = error instanceof BaseError && error.walk(cause => {
              const data = typeof cause?.data === 'string' ? cause.data : cause?.data?.data;
              return cause?.code === 3 || typeof data === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(data);
            });
            if (reverted) {
              // Viem's default fallback matches revert wording. Supply the
              // standard code and wording even for generic/custom RPC errors.
              throw Object.assign(new ExecutionRevertedError({cause: error}), {
                code: ExecutionRevertedError.code,
                message: 'execution reverted',
              });
            }
            if (temporarilyUnavailable(error)) {
              unavailableUntil = Date.now() + 60_000;
              Object.assign(error, {[transientFailure]: true});
            }
            throw error;
          }
        },
      };
    };
  });
  const reads = fallback(transports, {rank: false, retryCount: 0, shouldThrow: error => error[transientFailure] !== true});
  // Transaction preparation, stateful filters, broadcasts and unknown methods retain their routing.
  const legacy = fallback([...transports].reverse(), {rank: false, retryCount: 0});
  return parameters => {
    const publicFirst = reads(parameters), configuredFirst = legacy(parameters);
    return {...publicFirst, request: (args, requestOptions) =>
      (equivalentReads.has(args.method) ? publicFirst : configuredFirst).request(args, requestOptions)};
  };
}
