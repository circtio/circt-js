import { parentPort, workerData } from 'node:worker_threads';
import { openGraph, elaborate } from '@circt/circt';
import { Register } from './generators.mjs';

const session = openGraph(elaborate(Register));
try {
  parentPort.postMessage(session.poke('d', workerData).step().peek('q'));
} finally {
  session.close();
}
