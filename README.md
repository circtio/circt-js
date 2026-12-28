# CIRCT JavaScript SDK

Check hardware MLIR, emit bytecode and run an ARC testbench from Node.js.
This repository contains two npm workspaces.

| Package | Interface | Runtime dependency |
| --- | --- | --- |
| [@circt/core](core) | `verify`, `compileMLIR` | `circt-opt` |
| [@circt/sim](sim) | `simulate` | Matching `@circt/core` and `arcilator` |

## Test the SDK

Use Node.js 20.6 or later. Add the [firtool-1.143.0 distribution](https://github.com/llvm/circt/releases/tag/firtool-1.143.0)
to `PATH` so both `circt-opt` and `arcilator` resolve to that release.
With the shared Linux distribution, also put its `lib` directory on
`LD_LIBRARY_PATH`. The SDK needs no other project checkouts.

```sh
git clone https://github.com/circtio/circt-js.git
cd circt-js
npm ci --offline --ignore-scripts
npm test
npm pack --workspaces --ignore-scripts
```

The workspace links the SDK locally. The package manifest pins the
matching version of `@circt/core` for `@circt/sim`. The JIT executes
native code, so run only trusted designs and tools.

See the [clocked counter frontend](https://github.com/circtio/circt-js-examples)
to emit hardware MLIR, drive a clock and read a trace. The
[workspace](https://github.com/circtio/circt-workspace) pins compatible
revisions across the [CIRCT tooling and guides](https://github.com/circtio/circt-docs/tree/main/docs).
