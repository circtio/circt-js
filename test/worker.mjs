import { parentPort, workerData } from 'node:worker_threads';
import { openGraph, elaborate } from '@circt/circt';
import { graphLibrary } from '@circt/core/native';
import { Register } from './generators.mjs';

if (typeof workerData === 'string') {
  // Leave two sessions open when the worker exits, including one older
  // than the explicitly released session. Keep this library reachable.
  const api = graphLibrary();
  const ids = Array.from({ length: 3 }, () =>
    BigInt(api.request(0n, { op: 'open', graph: elaborate(Register) }))
  );
  api.release(ids[1]);
  parentPort.postMessage(ids);
  if (workerData === 'terminate') parentPort.on('message', () => api.release(ids[0]));
} else {
  const session = openGraph(elaborate(Register));
  try {
    parentPort.postMessage(session.poke('d', workerData).step().peek('q'));
  } finally {
    session.close();
  }
}
