import assert from 'node:assert/strict';
import test from 'node:test';
import { defineModule, elaborate, openGraph, sint, uint } from '@circt/circt';

// Sweep both sides of the native interpreter's narrow/BigInt boundary.
// Exercise the same graph without compiling Verilog or loading Ruby.
const widths = [
  1, 2, 3, 4, 7, 8, 15, 16, 31, 32, 33, 63, 64, 65, 78, 125, 126, 127, 128, 129, 130, 255, 256, 257,
];
const shifts = [0n, 1n, 2n, 7n, 16n, 63n, 127n, 128n, 255n];

function arithmetic(type, width) {
  return defineModule('Arithmetic', (m) => {
    const a = m.input('a', type(width)),
      b = m.input('b', type(width)),
      k = m.input('k', uint(8));
    function emit(name, value) {
      m.output('result_' + name, value.type, value);
    }
    const math = ['add', 'addWrap', 'sub', 'subWrap', 'mul', 'div', 'rem'];
    const comparisons = ['eq', 'neq', 'lt', 'leq', 'gt', 'geq'];
    for (const op of [...math, ...comparisons, 'and', 'or', 'xor', 'cat']) emit(op, a[op](b));
    for (const op of ['not', 'neg', 'andR', 'orR', 'xorR', 'cvt', 'asUInt', 'asSInt']) emit(op, a[op]());
    emit('left', a.shl(k));
    emit('right', a.shr(k));
    emit('wrap', a.shlWrap(k));
    emit('pad', a.pad(width + 2));
    emit('top', a.head(1));
    emit('bottom', a.bits(0));
    emit('constant', a.shl(3));
  });
}

// Derive each result directly from integer arithmetic. In particular, do
// not use inferred DSL widths to decide which bits of a result to keep.
function vectors(type, w) {
  const cast = type === sint ? BigInt.asIntN : BigInt.asUintN;
  const narrow = (x) => cast(w, x);
  const sign = 1n << BigInt(w - 1),
    mask = 2n * sign - 1n;
  const words = [
    0n,
    1n,
    3n,
    mask,
    mask - 1n,
    sign,
    sign - 1n,
    0x0123456789abcdefn,
    0x9999999999999999999999999999999999999999n,
  ].map(narrow);
  return words.flatMap((a, i) =>
    words.map((b, j) => {
      const k = shifts[(i + j) % shifts.length];
      const ones = (a & mask).toString(2).replaceAll('0', '').length;
      return {
        inputs: [a, b, k],
        expected: {
          add: a + b,
          addWrap: narrow(a + b),
          sub: cast(w + 1, a - b),
          subWrap: narrow(a - b),
          mul: a * b,
          div: b ? a / b : 0n,
          rem: b ? a % b : 0n,
          and: a & b,
          or: a | b,
          xor: a ^ b,
          eq: a === b,
          neq: a !== b,
          lt: a < b,
          leq: a <= b,
          gt: a > b,
          geq: a >= b,
          cat: ((a & mask) << BigInt(w)) | (b & mask),
          not: narrow(~a),
          neg: -a,
          andR: ones === w,
          orR: ones > 0,
          xorR: ones % 2,
          cvt: a,
          asUInt: a & mask,
          asSInt: BigInt.asIntN(w, a),
          left: a << k,
          right: a >> k,
          wrap: narrow(a << k),
          pad: a,
          top: (a & sign) !== 0n,
          bottom: a & 1n,
          constant: a << 3n,
        },
      };
    })
  );
}

for (const type of [uint, sint]) {
  const kind = type === sint ? 'signed' : 'unsigned';
  test(kind + ' arithmetic agrees with BigInt at widths from 1 to 257 bits', () => {
    for (const w of widths) {
      const samples = vectors(type, w);
      const keys = Object.keys(samples[0].expected);
      const sim = openGraph(elaborate(arithmetic(type, w)));
      try {
        const results = sim.batch({
          inputs: ['a', 'b', 'k'],
          outputs: keys.map((key) => 'result_' + key),
          rows: samples.map((s) => s.inputs),
        });
        assert.equal(results.length, samples.length);
        for (const [i, { inputs, expected }] of samples.entries()) {
          for (const [column, key] of keys.entries()) {
            const actual = results[i][column];
            const want = BigInt(expected[key]);
            assert.equal(actual, want, kind + ' ' + w + '-bit ' + key + ' with inputs ' + inputs);
          }
        }
      } finally {
        sim.close();
      }
    }
  });
}
