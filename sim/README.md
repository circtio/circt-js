# @circt/sim

## Run a graph interactively

The npm release archives provide the Rust interpreter through
`@circt/core` on Linux with glibc 2.34+ and macOS 11+ (x64 and Arm64).
For a source build, run `npm run build:graph` at the root of the SDK
with the matching `circt-runtime` checkout alongside it.
Use `openGraph(graph)` on a
construction graph from either the JavaScript or Ruby frontend. The
interpreter runs synchronously in the calling Node thread with no CIRCT
tools. Give a worker its own session for lengthy runs. Call `close()`
when finished so the simulation is released immediately. The native
binding also cleans up outstanding sessions when the worker exits or
is terminated. Other workers and the parent keep their own sessions.

```js
import { openGraph } from '@circt/sim';

export function exercise(counterGraph) {
  const dut = openGraph(counterGraph);
  try {
    dut.poke('reset', true).step().poke('reset', false);
    const state = dut.snapshot();
    const afterTen = dut.step(10).peek('out');
    dut.restore(state);
    return [afterTen, dut.step(1).peek('out')];
  } finally {
    dut.close();
  }
}
```

* `describe()` lists ports, internal signals and memories. Dots separate
  instance, field and vector indices. `peek` returns a BigInt or `null`
  for an unknown word. Drive safe integers, BigInts, decimal strings,
  booleans or `null`.
* `evaluate()` settles signals. `commit()` samples edges at the current
  clock levels. `step(3, ['a', 'b'])` pulses both clocks together three
  times. The default clock port is named `clock`.
* `run({ inputs, outputs, commit })` returns named samples.
  `vectors` accepts an array of runs and `batch` accepts named columns
  with dense rows. Both reduce calls across the native interface.
* `readRegister`, `writeRegister`, `readMemory` and `writeMemory` settle
  staged inputs before accessing state. This applies an asynchronous
  reset change without consuming a clock edge.
* `reset()` restores
  the startup frame. It differs from pulsing a reset input. Use
  `snapshot()` and `restore()` on the same design to rewind.
* Missing native libraries and unsupported graph operations raise errors.
  Use an explicit host model for software devices. The standalone
  interpreter does not execute arbitrary JavaScript callbacks.

### Verify a running design

Use `m.verify('assert', 'valid', { clock, predicate: ok })` in a generator.
After stepping, call `dut.events()` to drain verification events in order.
An enabled rising edge samples the values before the registers update.
Failed assertions and assumptions, successful coverage hits, print arguments
and stop codes are reported with the check's path and source location.
The caller decides when to end the run. Snapshots preserve the queue and
reset clears it. Drain regularly during long runs. An edge that would
exceed 4,096 records or 8 MiB of pending messages raises an error.

## Run an MLIR testbench

Run a trusted MLIR testbench using the native Arcilator JIT from Node.js.
This module is part of the
[CIRCT JavaScript SDK](https://github.com/circtio/circt-js), an independent
project unaffiliated with upstream LLVM and CIRCT.

Use Node.js 20 or newer with the [firtool-1.162.0](https://github.com/llvm/circt/releases/tag/firtool-1.162.0)
distribution's `circt-opt` and `arcilator` on PATH. This package uses
`@circt/core` to verify input and pass MLIR bytecode to Arcilator.

Follow the [checkout instructions](https://github.com/circtio/circt-js#test-the-sdk)
to link the simulator and compiler locally. Run this example from the
checkout root on Node.js 20.6 or newer. The included `register.mlir` samples an eight-bit
register before and after a rising edge.

```js
import { readFile } from 'node:fs/promises';
import { simulate } from '@circt/sim';

const bench = await readFile(new URL('./register.mlir', import.meta.resolve('@circt/sim')));
const { samples } = await simulate(bench);
console.log(samples); // [{ name: 'q', value: 0n }, { name: 'q', value: 42n }]
```

`simulate(textOrBytes, { entry: 'main', timeoutMs: 30000 })` expects
an MLIR module with a no-argument function and an ARC simulation harness.
The testbench drives ports, steps time and emits samples. Each output line
matching `name = hex` becomes an unsigned bigint sample, in order. Inspect
`stdout` and `stderr` for raw output. The preview limits each Arcilator
stream to 8 MiB. The timeout applies separately to each Arcilator process.

Only run trusted modules and tools. The JIT executes native code with your
account's permissions, and verification does not make untrusted code safe.
This is a Node.js API. It does not run inside a browser. MIT licensed.
