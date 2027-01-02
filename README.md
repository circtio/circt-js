# CIRCT JavaScript SDK

Use [`@circt/circt`](circt) to build hardware in JavaScript or TypeScript,
step it in Node and compile it through CIRCT. The DSL emits the same
`circt.construction.v2` graphs as Ruby. Both clients use the Rust interpreter.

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

See [writing generators](core/README.md), [running graphs](sim/README.md)
and [CPU and board examples](https://github.com/circtio/circt-js-examples).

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

## Compile and simulate MLIR

Install the [CIRCT tools](#test-the-sdk) to use a preexisting MLIR module.

Save this as `sum.mjs` and run `node sum.mjs`.

```js
import { compileMLIR, simulate } from '@circt/circt';

const bytecode = await compileMLIR(`func.func @main() {
  %a = arith.constant 40 : i8
  %b = arith.constant 2 : i8
  %sum = comb.add %a, %b : i8
  arc.sim.emit "sum", %sum : i8
  return
}`);
const { samples } = await simulate(bytecode);
console.log(samples); // [{ name: 'sum', value: 42n }]
```

Start with the [eight-bit adder](circt/README.md#add-two-eight-bit-numbers)
or try the [clocked counter](https://github.com/circtio/circt-js-examples).
Simulation runs native code. Run only trusted designs.

| Package | Public API | External tools |
| --- | --- | --- |
| [@circt/circt](circt) | All exports from both packages below | Depends on the operations used |
| [@circt/core/dsl](core/dsl) | `defineModule`, `elaborate`, types and expressions | None |
| [@circt/core](core) | `exportGraph`, `requestHost` | Node bridge and compiler host |
| [@circt/sim](sim) | `openGraph`, `GraphSession` | Node bridge and Rust interpreter |
| [@circt/core](core) | `verify`, `compileMLIR`, `InvalidModule`, `RELEASE` | `circt-opt` |
| [@circt/sim](sim) | `simulate`, `SimulationOptions` and `SimulationResult` types | `circt-opt` and `arcilator` |

The umbrella pins both dependencies and re-exports the original functions,
error class and TypeScript declarations. An application using both entry
points can catch the same `InvalidModule` from either one. The browser,
renderer and examples have separate repositories.

## Test the SDK

Use Node.js 20.6 or later. Add the [firtool-1.162.0 distribution](https://github.com/llvm/circt/releases/tag/firtool-1.162.0)
to `PATH` so both `circt-opt` and `arcilator` resolve to that release.
With the shared Linux distribution, put its `lib` directory on
`LD_LIBRARY_PATH`. Run these commands after building the interpreter.

```sh
npm test
npm run test:graph
npm pack --workspaces --ignore-scripts
```

The graph tests run without compiler tools. They compare 32 operations
with JavaScript BigInt arithmetic across signed and unsigned widths from
1 to 257 bits, including overflow, large shifts and zero divisors.

To compare generators with Ruby, set `CIRCT_GRAPH_VECTORS` to the output
file of `ruby --disable-gems ../circt-rb/test/graph_vectors.rb` and run
`npm run test:parity`. Set `CIRCT_HOST_BIN` to the directory containing
`libcirctio` and `circt-worker` for FIRRTL, hardware MLIR and SystemVerilog
compilation. CI pins the matching host and runtime in
[`setup-graph`](.github/actions/setup-graph/action.yml).

With TypeScript 5.9.3 on `PATH`, run `npm run test:packed`. It packages
each workspace, installs the umbrella in an isolated project and resolves
its dependencies from the local archives. It runs the documented addition
and overflow examples and type-checks a consumer with NodeNext resolution.
Use `CIRCT_REQUIRE_GRAPH=1 npm run test:packed` to require the native
build and test the Node REPL with an empty tool path. A local archive
only contains platforms built under `native/prebuilds`.

## Release order

The [archives workflow](.github/workflows/archives.yml) builds each
target from the pinned runtime, assembles one set of tarballs with
`npm run pack:release` and runs that set on all four targets. Use
the `npm-sdk` artifact from a passing run. A plain `npm pack` from a
checkout can omit platforms.

Keep the internal dependency versions exact. Publish `@circt/core` first,
then `@circt/sim`, and finally `@circt/circt`. The root `@circt/js`
workspace is private. Check that one umbrella installation resolves a single
copy of the compiler package before promoting a release to the default tag.

The [CIRCT workspace](https://github.com/circtio/circt-workspace)
pins compatible revisions of the SDK, examples and compiler tooling.
