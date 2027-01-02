# @circt/circt

Elaborate circuits, step a graph or run MLIR testbenches from Node.js.
One import provides the DSL, compiler, simulators and TypeScript types.
This independent SDK is part of [circtio](https://github.com/circtio).

## Run from source

The source build uses the local npm workspaces. Save the example in the checkout root.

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

Use Node.js 20.6 or later. The `0.3.0-alpha.1` release archives include
the Rust graph interpreter and Node-API bridge for Linux with glibc 2.34+
and macOS 11+ on x64 and Arm64. The interpreter runs without compiler tools.
For the preview, extract the `npm-sdk` artifact from a passing
[JavaScript release archives run](https://github.com/circtio/circt-js/actions)
to `sdk/` in a new project. Run `npm init -y` and then
`npm install --offline --ignore-scripts ./sdk/*.tgz`. Start `node`
in the project directory.

Once the version is available on npm, you can install it directly.

```sh
npm install @circt/circt@0.3.0-alpha.1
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
For a source build, install the Node headers, a C compiler and stable Rust.
Place `circt-runtime` beside `circt-js`. In `circt-js` run
`npm ci --offline --ignore-scripts` and `npm run build:graph`.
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

## Run a board

Install `@circt/examples-cpu8` for one processor or `@circt/examples`
for [all seven boards](https://github.com/circtio/circt-js-examples).
Both packages depend on the same version of `@circt/circt`. The board
harnesses use `openBoard(definition)` from `@circt/circt/board`.
It drives inputs low and initializes empty storage to zero, using literal
reset values for registers that have them. Use
`openColdGraph(graph, { powerOn: { 'Timer.q': 250 } })` for a graph
with a custom startup value. Explicit hardware presets take priority.
These startup choices affect only the session. Use `openGraph` to keep
unknown values.
