import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { extension, prebuilds, interpreter } from './platform.js';
import { decode, encode } from './json.js';

const require = createRequire(import.meta.url);
const compilers = new Map();
let api;

function bridge() {
  const path = join(prebuilds(), 'bridge.node');
  if (!api && !existsSync(path))
    throw new Error(
      'The native Node-API bridge is missing. Run npm run build:native in circt-js or install its native package.'
    );
  return (api ??= require(path));
}

/** The host is opened only for explicit compiler or importer requests. */
export function requestHost(operation, payload, { bin = process.env.CIRCT_HOST_BIN } = {}) {
  if (typeof operation !== 'string' || !operation.length) throw new TypeError('expected a host operation');
  if (!bin)
    throw new Error('Set CIRCT_HOST_BIN to the compiler directory containing libcirctio and circt-worker');
  const path = resolve(bin);
  const native = bridge();
  if (!compilers.has(path))
    compilers.set(path, native.load(join(path, 'libcirctio.' + extension), Buffer.from(path)));
  const bytes = Buffer.from(encode(payload));
  let result;
  try {
    result = native.request(compilers.get(path), Buffer.from(operation), bytes);
  } catch (error) {
    if (!error.message.startsWith('{')) throw error;
    const diagnostic = JSON.parse(error.message);
    throw Object.assign(new Error(diagnostic.message, { cause: error }), { diagnostic });
  }
  return decode(result.toString('utf8'));
}

export function exportGraph(graph, target = 'firrtl', { bound, ...options } = {}) {
  if (graph?.format !== 'circt.construction.v2') throw new TypeError('expected a circt.construction.v2 graph');
  return requestHost('typed.export', { circuit: graph, target, bound }, options);
}

// Graph simulation loads only the standalone interpreter. The two functions
// close over the external so its native code stays loaded for active sessions.
export function graphLibrary(path) {
  const native = bridge();
  const selected = path ?? process.env.CIRCT_GRAPH_LIBRARY ?? join(prebuilds(), interpreter);
  if (!existsSync(selected))
    throw new Error('Missing ' + selected + '. Run npm run build:graph or set CIRCT_GRAPH_LIBRARY.');
  const lib = native.load(resolve(selected));
  return {
    request(session, input) {
      const result = native.request(lib, session, Buffer.from(JSON.stringify(input)));
      const response = JSON.parse(result.toString('utf8'));
      if (response.ok !== true) throw new Error(response.error ?? 'graph request failed');
      return response.value;
    },
    release(session) {
      return native.release(lib, session);
    },
  };
}
