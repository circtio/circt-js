# CIRCT hardware generators and compiler client

## Write a generator

The `@circt/core/dsl` entry point builds ordinary serializable
`circt.construction.v2` graphs without loading a native library.
Parameters specialize hardware when `elaborate` calls the generator.
Reuse an instance with `m.instance('left', Adder, { bits: 16 })` and
connect its inputs through `.field('a').connect(...)`.

```js
import { defineModule, elaborate, uint } from '@circt/core/dsl';

const Adder = defineModule('Adder', { bits: 8 }, (m, { bits }) => {
  const a = m.input('a', uint(bits));
  const b = m.input('b', uint(bits));
  m.output('sum', uint(bits + 1), a.add(b));
  m.output('low', uint(bits), a.addWrap(b));
});
const graph = elaborate(Adder, { bits: 16 });
console.log(graph.format, graph.top);
```

Use `sint` for two's complement, `bool` for predicates and `vec` and
`bundle` for structured signals. Use BigInt for constants above 53 bits.
Use `eq`, `and`, `mux` and `m.when` to describe hardware. JavaScript
conditionals execute during elaboration. `add` and `sub` reserve a carry
bit. `addWrap` and `subWrap` keep the wider operand's width. `div` and
`rem` yield zero for a zero divisor. Cast operands explicitly when mixing
signed and unsigned types, except for multiplication.

Use `m.clocked()` for clock and reset, `m.reg` for state and `m.memory`
for structured banks with explicit read and write ports. See the
[declarations](dsl/index.d.ts) for overloads and options. Source locations
are enabled by default. Pass `{ locations: false }` as the third argument
to `elaborate` to omit them.

The release archive bundles the bridge for Linux with glibc 2.34+ and macOS 11+
on x64 and Arm64. For a source build, run `npm run build:native` from
the SDK checkout and set `CIRCT_HOST_BIN` to the directory containing the matching
`libcirctio` and `circt-worker`. With the host and its pinned CIRCT
dependencies installed, import `exportGraph` from `@circt/core`.
`exportGraph(graph, 'system_verilog').text` emits SystemVerilog.
Targets include `firrtl`, `firrtl_mlir` and `hw_mlir`.

## Instrument or specialize a design

`m.probe('tap', value)` creates a read-only probe at module scope.
Use `m.readProbe(tap)` to sample it. Group optional checks with
`m.layer('Debug', () => { ... })`. Nested layers use dotted names.
The third argument of `elaborate` accepts `{ layers: ['Debug.Trace'] }`
to keep a selected subtree and its parents. Omit the option to include
every layer or pass an empty array to elide the checks.

`m.instanceChoice('unit', 'Mode', Base, { Fast, Small })` declares late
binding between compatible module generators. The interpreter uses
`Base` when the choice remains open. To resolve it during elaboration
pass `{ choices: { Mode: 'Fast' } }`. Referencing an unknown option, case
or layer raises an error.

## Verify MLIR

Verify hardware MLIR in JavaScript or TypeScript and save bytecode. This module
is part of the [CIRCT JavaScript SDK](https://github.com/circtio/circt-js),
an independent project unaffiliated with upstream LLVM and CIRCT.

Use Node.js 20 or newer. Install [firtool-1.162.0](https://github.com/llvm/circt/releases/tag/firtool-1.162.0)
and add its `bin` directory to `PATH`. The package uses a local compiler
process and requires no npm dependencies. Run the example from the root
of the SDK checkout after linking its npm workspaces.

```sh
git clone --depth 1 https://github.com/circtio/circt-js.git
cd circt-js
npm ci --offline --ignore-scripts
```

```js
import { compileMLIR, verify } from '@circt/core';
import { writeFile } from 'node:fs/promises';

const mlir = 'hw.module @Identity(in %a: i8, out y: i8) { hw.output %a : i8 }';
const bytes = await compileMLIR(mlir);
await verify(bytes);
await writeFile('identity.mlirbc', bytes);
```

Both functions accept text or a Uint8Array. Invalid MLIR rejects with
`InvalidModule` containing the compiler diagnostic. A missing executable
raises a process error. The API is experimental. MIT licensed.
