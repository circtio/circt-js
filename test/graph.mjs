import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { graphLibrary } from '@circt/core/native';
import {
  defineModule,
  elaborate,
  openGraph,
  asyncReset,
  bool,
  clock,
  sint,
  uint,
  vec,
  exportGraph,
} from '@circt/circt';
import { Counter, Nested, RAM, Register, SignedWide, Widths } from './generators.mjs';

function withGraph(t, definition, parameters, options) {
  const session = openGraph(elaborate(definition, parameters), options);
  t.after(() => session.close());
  return session;
}

test('independent native sessions, clock edges, register access and snapshots', (t) => {
  const a = withGraph(t, Register);
  const b = withGraph(t, Register);
  assert.equal(a.peek('q'), 165n);
  a.poke('reset', true).step().poke('reset', false);
  assert.equal(a.peek('q'), 2n);
  assert.equal(a.peek('clock'), 0n);
  a.poke('d', 127).poke('clock', 1).evaluate();
  assert.equal(a.peek('q'), 2n);
  assert.equal(a.commit().readRegister('saved'), 127n);
  const state = a.snapshot();
  assert.equal(a.poke('d', 9).commit().peek('q'), 127n);
  assert.equal(a.step().peek('q'), 9n);
  assert.equal(a.writeRegister('saved', -2n).peek('q'), 254n);
  assert.equal(a.restore(state).peek('q'), 127n);
  assert.equal(b.peek('q'), 165n);
  assert.equal(a.reset().peek('q'), 165n);
  assert.throws(() => withGraph(t, Counter).restore(state));
});

test('register access settles a pending async reset without consuming a clock edge', (t) => {
  const Async = defineModule('Async', (m) => {
    const domain = m.clocked(asyncReset());
    const d = m.input('d', 8);
    const value = m.reg('value', 8, { ...domain, init: 19 });
    value.connect(d);
    m.output('q', 8, value);
  });
  const sim = withGraph(t, Async);
  sim.writeRegister('value', 22).poke('reset', 1);
  assert.equal(sim.readRegister('value'), 19n);
  sim.poke('reset', 0).poke('clock', 1).poke('d', 8);
  assert.equal(sim.writeRegister('value', 3).peek('q'), 3n);
  assert.equal(sim.commit().readRegister('value'), 8n);
});

test('memory writes use the current enable of an asynchronous reset driven from RAM', (t) => {
  const MemoryReset = defineModule('MemoryReset', (m) => {
    const clk = m.input('clk', clock());
    const enable = m.input('enable', bool());
    const bank = m.memory('bank', 1, { clock: clk, depth: 2, initial: [0, 0] });
    const reset = enable.and(bank.read(m.lit(0, 1))).asAsyncReset();
    const q = m.reg('state', 8, { clock: clk, reset, init: 19, preset: 42 });
    q.connect(q);
    m.output('q', 8, q);
  });
  const sim = withGraph(t, MemoryReset);
  sim.poke('enable', 1).evaluate();
  sim.poke('enable', 0).writeMemory('bank', [1]);
  assert.equal(sim.peek('q'), 42n);
  assert.equal(sim.poke('enable', 1).peek('q'), 19n);
});

test('unknown words and explicit initialization survive reset', (t) => {
  const bank = withGraph(t, RAM, { initialized: false });
  assert.deepEqual(bank.readMemory('bank', 0, 4), [null, null, null, null]);
  bank.writeMemory('bank', Uint8Array.of(0, 1, 255), 1);
  assert.deepEqual(bank.readMemory('bank', 0, 4), [null, 0n, 1n, 255n]);
  assert.deepEqual(bank.run({ inputs: { address: 2 } }), { q: 1n });
  const state = bank.snapshot();
  bank.poke('address', 2).poke('write', 1).poke('data', 42).step();
  assert.deepEqual(bank.readMemory('bank', 2), [42n]);
  assert.equal(bank.restore(state).peek('q'), 1n);
  bank.reset();
  assert.equal(bank.peek('q'), null);
  const initialized = withGraph(t, RAM, undefined, { memories: { bank: 42 } });
  assert.equal(initialized.peek('q'), 42n);
  assert.equal(initialized.writeMemory('bank', [1]).reset().peek('q'), 42n);
  const counter = withGraph(t, Counter, undefined, { registers: { state: 8 } });
  assert.equal(counter.poke('enable', 1).step(17).peek('count'), 9n);
  assert.equal(counter.reset().peek('count'), 8n);
});

test('wide input remains exact in batches and signed results remain negative', (t) => {
  const math = withGraph(t, Widths, { bits: 129 });
  const max = (1n << 129n) - 1n;
  assert.deepEqual(
    math.batch({
      inputs: ['a', 'b'],
      outputs: ['wrapped', 'full'],
      rows: [
        [max, 1n],
        ['1', true],
        [0, false],
      ],
    }),
    [
      [0n, max + 1n],
      [2n, 2n],
      [0n, 0n],
    ]
  );
  assert.deepEqual(
    math.poke('a', 17).vectors([
      { inputs: { b: 1 }, outputs: ['wrapped'] },
      { inputs: { b: 2 }, outputs: ['full'] },
    ]),
    [{ wrapped: 18n }, { full: 19n }]
  );
  const signed = withGraph(t, SignedWide);
  assert.equal(signed.run({ inputs: { lhs: -2, rhs: 1 }, outputs: ['sum'] }).sum, -1n);
  assert.throws(() => math.poke('a', Number.MAX_SAFE_INTEGER + 1), /BigInt/);
  assert.throws(() => math.poke('a', '4.5'), /BigInt/);
  assert.throws(() => math.batch({ inputs: ['a'], rows: [[]] }), /row/);
});

test('signed literals, mixed products and deterministic zero divisors', (t) => {
  const Arithmetic = defineModule('Arithmetic', (m) => {
    const n = m.input('n', sint(8));
    const d = m.input('d', sint(4));
    const k = m.input('k', uint(4));
    m.output('sum', sint(9), n.add(1));
    m.output('small', bool(), n.lt(0));
    m.output('bits_result', sint(8), n.or(1));
    m.output('product', sint(12), n.mul(k));
    m.output('quotient', sint(9), n.div(d));
    m.output('remainder', sint(4), n.rem(d));
    m.output('unsigned_remainder', uint(4), k.rem(3));
  });
  const s = withGraph(t, Arithmetic);
  assert.deepEqual(s.run({ inputs: { n: -8, d: 3, k: 14 } }), {
    sum: -7n,
    small: 1n,
    bits_result: -7n,
    product: -112n,
    quotient: -2n,
    remainder: -2n,
    unsigned_remainder: 2n,
  });
  assert.deepEqual(s.run({ inputs: { n: -128, d: 0, k: 15 } }), {
    sum: -127n,
    small: 1n,
    bits_result: -127n,
    product: -1920n,
    quotient: 0n,
    remainder: 0n,
    unsigned_remainder: 0n,
  });
  assert.equal(s.run({ inputs: { d: -1 } }).quotient, 128n);
  if (process.env.CIRCT_HOST_BIN) {
    assert.match(exportGraph(elaborate(Arithmetic), 'system_verilog').text, /module Arithmetic/);
  }
});

test('aggregate and child signal names are introspectable', (t) => {
  const pair = withGraph(t, Nested);
  const { signals } = pair.describe();
  assert.ok(signals.some((s) => s.name === 'left.saved' && s.width === 8));
  pair.poke('data.0', 10).poke('data.1', 20).step();
  assert.equal(pair.peek('result.0'), 10n);
  assert.equal(pair.peek('result.1'), 20n);
  assert.equal(pair.readRegister('left.saved'), 10n);
});

test('verification samples pre-edge words and preserves pending events across a rewind', (t) => {
  const Watch = defineModule('Watch', (m) => {
    const clk = m.input('clock', clock());
    const ok = m.input('ok');
    const count = m.reg('count', 129, { clock: clk, preset: 1n << 100n });
    count.connect(count.addWrap(1));
    m.output('observed', 129, count);
    m.at('watch.mjs', 17, () => {
      m.verify('assert', 'valid', { clock: clk, predicate: ok, message: 'expected valid' });
      m.verify('assume', 'legal', { clock: clk, predicate: ok });
      m.verify('cover', 'seen', { clock: clk, predicate: ok });
      m.verify('printf', 'trace', { clock: clk, message: 'q=%d', args: [count] });
      m.verify('stop', 'done', { clock: clk, enable: ok, code: 23 });
    });
  });
  const checker = withGraph(t, Watch);
  checker.poke('ok', false).evaluate();
  assert.deepEqual(checker.events(), []);
  checker.step();
  const saved = checker.snapshot();
  const lost = checker.events();
  assert.deepEqual(
    lost.map((event) => event.kind),
    ['assert', 'assume', 'printf']
  );
  assert.deepEqual(lost[0], {
    kind: 'assert',
    path: 'valid',
    name: 'valid',
    message: 'expected valid',
    args: [],
    code: 0,
    loc: ['watch.mjs', 17],
  });
  assert.deepEqual(lost[2].args, [1n << 100n]);
  assert.deepEqual(checker.events(), []);
  checker.poke('ok', true).step();
  const hit = checker.events();
  assert.deepEqual(
    hit.map((event) => event.kind),
    ['cover', 'printf', 'stop']
  );
  assert.deepEqual(hit[1].args, [(1n << 100n) + 1n]);
  assert.equal(hit[2].code, 23);
  assert.deepEqual(checker.restore(saved).events(), lost);
  assert.deepEqual(checker.step().reset().events(), []);
  if (process.env.CIRCT_HOST_BIN) {
    assert.match(exportGraph(elaborate(Watch), 'firrtl').text, /assert\(/);
  }
});

test('debug layers, read-only probes and interchangeable instances share the graph', (t) => {
  const cell = (name, invert) =>
    defineModule(name, (m) => {
      const d = m.input('d', uint(8));
      m.output('y', uint(8), invert ? d.not() : d);
    });
  const pass = cell('Pass', false);
  const invert = cell('Invert', true);
  const Observe = defineModule('Observe', (m) => {
    const clk = m.input('clock', clock());
    const data = m.input('data', uint(8));
    const unit = m.instanceChoice('unit', 'Mode', pass, { Plain: pass, Invert: invert });
    unit.field('d').connect(data);
    const y = unit.field('y');
    const tap = m.probe('tap', y);
    m.output('result', uint(8), m.readProbe(tap));
    m.layer('Debug', () => {
      m.layer('Trace', () => m.verify('printf', 'watch', { clock: clk, message: 'y=%d', args: [y] }));
    });
  });
  function sample(opts) {
    const graph = elaborate(Observe, {}, opts);
    const dut = openGraph(graph);
    t.after(() => dut.close());
    const result = dut.poke('data', 0x2a).step().peek('result');
    return { graph, result, events: dut.events() };
  }
  const plain = sample({ layers: [] });
  assert.equal(plain.result, 42n);
  assert.deepEqual(plain.events, []);
  assert.equal(plain.graph.layers, undefined);
  assert.ok(plain.graph.modules.at(-1).items.some((x) => x.op === 'choice'));
  const debug = sample({ layers: ['Debug.Trace'], choices: { Mode: 'Invert' } });
  assert.equal(debug.result, 213n);
  assert.deepEqual(
    debug.events.map((e) => e.args),
    [[213n]]
  );
  assert.deepEqual(
    debug.graph.layers.map((l) => l.name),
    ['Debug', 'Debug.Trace']
  );
  assert.throws(() => elaborate(Observe, {}, { layers: ['Dbg'] }), /unknown layer/i);
  assert.throws(() => elaborate(Observe, {}, { choices: { Mode: 'Unknown' } }), /unknown choice/i);
  if (process.env.CIRCT_HOST_BIN) {
    assert.match(exportGraph(plain.graph, 'firrtl').text, /instchoice/);
    const text = exportGraph(debug.graph, 'firrtl').text;
    assert.match(text, /layerblock Debug/);
    assert.match(text, /define tap/);
    assert.match(exportGraph(debug.graph, 'hw_mlir').text, /hw\.module @Observe/);
  }
});

test('masked aggregate banks preserve untouched lanes', (t) => {
  const Masked = defineModule('Masked', (m) => {
    const clk = m.input('clock', clock());
    const mask = m.input('mask', vec(2, bool()));
    const data = m.input('data', vec(2, uint(8)));
    const ram = m.memory('words', data.type, {
      depth: 2,
      clock: clk,
      initial: [
        [3, 4],
        [5, 6],
      ],
    });
    ram.write(0, data, { mask });
    m.output('result', data.type, ram.read(0));
  });
  const s = withGraph(t, Masked);
  s.poke('mask.0', 1).poke('mask.1', 0).poke('data.0', 11).poke('data.1', 22).step();
  assert.deepEqual(s.run(), { 'result.0': 11n, 'result.1': 4n });
  s.poke('mask.0', 0).poke('mask.1', 1).step();
  assert.deepEqual(s.run(), { 'result.0': 11n, 'result.1': 22n });
});

test('two simultaneous clocks sample pre-edge state', (t) => {
  const Pair = defineModule('Pair', (m) => {
    const a = m.reg('a', 8, { clock: m.input('a_clk', clock()), preset: 1 });
    const b = m.reg('b', 8, { clock: m.input('b_clk', clock()), preset: 2 });
    a.connect(b);
    b.connect(a);
    m.output('x', 8, a);
    m.output('y', 8, b);
  });
  const s = withGraph(t, Pair);
  s.step(1, ['a_clk', 'b_clk']);
  assert.deepEqual(s.run(), { x: 2n, y: 1n });
  assert.deepEqual(s.step(1, 'b_clk').run(), { x: 2n, y: 2n });
});

test('invalid requests never run foreign code and a closed handle stays closed', (t) => {
  const s = withGraph(t, RAM);
  assert.throws(() => s.peek('missing'));
  assert.throws(() => s.poke('q', 1));
  assert.throws(() => s.step(-1), /nonnegative/);
  assert.throws(() => s.step(1, []), /at least one clock/);
  assert.throws(() => s.readMemory('bank', 3, 2));
  assert.throws(() => s.writeMemory('bank', [1, 2], 3));
  assert.throws(() => s.restore('invalid'));
  assert.throws(() => s.readRegister('address'));
  assert.throws(() => openGraph({ format: 'circt.construction.v1' }), /v2/);
  assert.throws(() => openGraph(elaborate(RAM), { library: '/no/such/library.so' }), /Missing/);
  s.close();
  assert.ok(s.closed);
  assert.throws(() => s.reset(), /closed/);
  assert.throws(() => s.peek('q'), /closed/);
  assert.throws(() => s.describe(), /closed/);
  assert.throws(() => s.step(), /closed/);
  s.close();
  const api = graphLibrary();
  for (let i = 0; i < 32; ++i) {
    const id = BigInt(api.request(0n, { op: 'open', graph: elaborate(RAM) }));
    assert.equal(api.release(id), true);
    assert.equal(api.release(id), false);
    assert.throws(() => api.request(id, { op: 'reset' }), /closed/);
  }
});

test('worker isolates own their sessions', async () => {
  const url = new URL('./worker.mjs', import.meta.url);
  const results = await Promise.all(
    [17, 34].map(
      (value) =>
        new Promise((resolve, reject) => {
          const worker = new Worker(url, { workerData: value });
          worker.once('error', reject);
          worker.once('message', resolve);
        })
    )
  );
  assert.deepEqual(results, [17n, 34n]);
});

for (const how of ['exit', 'terminate']) {
  test(`worker ${how} releases its remaining sessions and leaves the parent live`, async (t) => {
    const api = graphLibrary();
    const parent = BigInt(api.request(0n, { op: 'open', graph: elaborate(Register) }));
    t.after(() => api.release(parent));
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), { workerData: how });
    const exited = once(worker, 'exit');
    const [ids] = await once(worker, 'message');
    t.after(() => ids.forEach((id) => api.release(id)));
    if (how === 'terminate') await worker.terminate();
    const [code] = await exited;
    if (how === 'exit') assert.equal(code, 0);
    for (const id of ids) {
      assert.throws(() => api.request(id, { op: 'reset' }), /closed/);
      assert.equal(api.release(id), false);
    }
    assert.equal(api.request(parent, { op: 'reset' }), null);
  });
}

test('board startup fills undriven state without changing the hardware or other sessions', async (t) => {
  const { openBoard, openColdGraph } = await import('@circt/circt/board');
  const Timer = defineModule('Timer', (m) => {
    const { clock } = m.clocked();
    const q = m.reg('q', uint(8), { clock });
    q.connect(q.addWrap(1));
    m.output('value', uint(8), q);
  });
  const graph = elaborate(Timer);
  const before = JSON.stringify(graph);
  const normal = openBoard(Timer);
  const warm = openColdGraph(graph, { powerOn: { 'Timer.q': 250 } });
  const preset = openBoard(Register);
  t.after(() => [normal, warm, preset].forEach((s) => s.close()));
  assert.equal(normal.peek('value'), 0n);
  assert.equal(warm.peek('value'), 250n);
  assert.equal(warm.step().peek('value'), 251n);
  assert.equal(preset.peek('q'), 165n);
  assert.equal(normal.peek('value'), 0n);
  assert.equal(JSON.stringify(graph), before);
});
