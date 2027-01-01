# CIRCT JavaScript SDK

Use [`@circt/circt`](circt) to verify hardware MLIR, compile it to bytecode
and simulate testbenches in Node.js. One dependency supplies the compiler
and simulator. Both packages are also available individually.

Use Node.js 20 or later with the [native CIRCT tools](#test-the-sdk).
The preview runs from source. Install the workspace links and save the
example below in the checkout root.

```sh
git clone --depth 1 https://github.com/circtio/circt-js.git
cd circt-js
npm ci --offline --ignore-scripts
```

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
`LD_LIBRARY_PATH`. The SDK needs no other project checkouts.

```sh
git clone https://github.com/circtio/circt-js.git
cd circt-js
npm ci --offline --ignore-scripts
npm test
npm pack --workspaces --ignore-scripts
```

With TypeScript 5.9.3 on `PATH`, run `npm run test:packed`. It packages
each workspace, installs the umbrella in an isolated project and resolves
its dependencies from the local archives. It runs the documented addition
and overflow examples and type-checks a consumer with NodeNext resolution.

## Release order

Keep the internal dependency versions exact. Publish `@circt/core` first,
then `@circt/sim`, and finally `@circt/circt`. The root `@circt/js`
workspace is private. Check that one umbrella installation resolves a single
copy of the compiler package before promoting a release to the default tag.

The [CIRCT workspace](https://github.com/circtio/circt-workspace)
pins compatible revisions of the SDK, examples and compiler tooling.
