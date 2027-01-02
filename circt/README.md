# @circt/circt

Elaborate circuits, step a graph or run MLIR testbenches from Node.js.
One import provides the DSL, compiler, simulators and TypeScript types.
This independent SDK is part of [circtio](https://github.com/circtio).

## Run from source

The preview uses the local npm workspaces. Save the example in the checkout root.

```sh
git clone --depth 1 https://github.com/circtio/circt-js.git
cd circt-js
npm ci --offline --ignore-scripts
```

Use Node.js 20 or later. Install the [firtool-1.162.0 distribution](https://github.com/llvm/circt/releases/tag/firtool-1.162.0)
separately. Add its `bin` directory to `PATH` for `circt-opt` and
`arcilator`. With the shared Linux build, add its `lib` directory to
`LD_LIBRARY_PATH`. Simulation runs native code. Run only trusted testbenches.

## Add two eight-bit numbers

Save as `add.mjs` and run `node add.mjs`. Change 40 to 254 to see the
eight-bit sum wrap to zero.

```js
import { compileMLIR, simulate } from '@circt/circt';

const bench = `func.func @main() {
  %a = arith.constant 40 : i8
  %b = arith.constant 2 : i8
  %sum = comb.add %a, %b : i8
  arc.sim.emit "sum", %sum : i8
  return
}`;

const bytecode = await compileMLIR(bench);
const { samples } = await simulate(bytecode);
console.log(samples); // [{ name: 'sum', value: 42n }]
```

## Try a circuit in Node

The graph preview runs from source. Use Node.js 20 or later on Linux or
macOS with its development headers, a C compiler and stable Rust. The
interpreter needs building once. Elaboration alone only needs Node.

```sh
git clone -b codex/portable-graph https://github.com/circtio/circt-js.git
git clone -b codex/portable-graph https://github.com/circtio/circt-runtime.git
cd circt-js
npm ci --offline --ignore-scripts
npm run build:graph
node
```

Enter the import first and wait for the prompt before pasting the rest.
You can also save this as `counter.mjs` and run `node counter.mjs`.
The reset loads zero, then the four-bit counter wraps after sixteen pulses.

```js
const { defineModule, elaborate, openGraph, uint } = await import('@circt/circt')
const Counter = defineModule('Counter', { bits: 8 }, (m, { bits }) => {
  const { clock, reset } = m.clocked()
  const q = m.reg('count', uint(bits), { clock, reset, init: 0 })
  q.connect(q.addWrap(1))
  m.output('out', uint(bits), q)
})
const dut = openGraph(elaborate(Counter, { bits: 4 }))
dut.poke('reset', true).step()
dut.poke('reset', false).step(19)
console.log(dut.peek('out')) // 3n
dut.close()
```

Simulation runs in-process without Ruby, CIRCT tools or a child process.
Set `CIRCT_RUNTIME_DIR` for a custom runtime checkout or
`CIRCT_GRAPH_LIBRARY` for an existing interpreter library.
Set `NODE_INCLUDE_DIR` if `node_api.h` is outside the Node installation.

## API

- `verify(input)` checks MLIR text or bytecode. A rejected module raises
  `InvalidModule` with the compiler diagnostic.
- `compileMLIR(input)` returns verified MLIR bytecode. Both compiler
  functions accept a string or a `Uint8Array`. `RELEASE` identifies the
  supported toolchain.
- `simulate(input, options?)` takes the same inputs. The entry point
  defaults to `main` and the per-process timeout to 30,000 milliseconds.
  It returns ordered samples with `bigint` values, plus stdout and stderr.
- TypeScript consumers can import `SimulationOptions` and
  `SimulationResult` with `import type`.

For an individual client, use [@circt/core](https://github.com/circtio/circt-js/tree/main/core)
or [@circt/sim](https://github.com/circtio/circt-js/tree/main/sim).
Try the [clocked counter](https://github.com/circtio/circt-js-examples)
for a design with registers, reset and a clock.
