import assert from 'node:assert/strict';
import test from 'node:test';
import { defineModule, elaborate, uint, sint, bool, clock, bundle, vec, flip } from '@circt/core/dsl';

const Widths = defineModule('Widths', { bits: 8 }, (m, { bits }) => {
  const a = m.input('a', uint(bits));
  const b = m.input('b', uint(bits));
  const wrapped = m.output('wrapped', uint());
  const full = m.output('full', uint());
  m.connect(wrapped, a.addWrap(b));
  m.connect(full, a.add(b));
});

test('matches the ordered circt-rb Widths generator through 129 bits', () => {
  for (const bits of [1, 8, 65, 129]) {
    const graph = elaborate(Widths, { bits });
    const [mod] = graph.modules;
    for (const item of [...mod.items, ...mod.body, mod]) {
      assert.match(item.loc[0], /dsl\.mjs$/);
      assert.ok(item.loc[1] > 0);
    }
    const clean = JSON.parse(JSON.stringify(graph, (k, v) => (k === 'loc' ? undefined : v)));
    assert.deepEqual(clean, {
      format: 'circt.construction.v2',
      top: 'Widths',
      modules: [
        {
          name: 'Widths',
          public: true,
          external: null,
          objects: [],
          annotations: [{ kind: 'parameter', name: 'bits', value: String(bits) }],
          items: [
            { op: 'input', name: 'a', type: { kind: 'uint', width: bits } },
            { op: 'input', name: 'b', type: { kind: 'uint', width: bits } },
            { op: 'output', name: 'wrapped', type: { kind: 'uint' } },
            { op: 'output', name: 'full', type: { kind: 'uint' } },
            { op: 'prim', name: 'add_wrap', args: [0, 1], params: [], signed: false },
            { op: 'prim', name: 'add', args: [0, 1], params: [], signed: false },
          ],
          body: [
            { op: 'connect', dst: 2, src: 4 },
            { op: 'connect', dst: 3, src: 5 },
          ],
        },
      ],
    });
  }
});

test('elaborates once per distinct configuration, with children before parents', () => {
  let visits = 0;
  const Sum = defineModule('Sum', { width: 4 }, (m, { width }) => {
    ++visits;
    const data = m.input('data', uint(width));
    m.output('next', uint(width), data.addWrap(1));
  });
  const Parent = defineModule('Pair', (m) => {
    for (const [index, width] of [4, 4, 9].entries()) {
      const child = m.instance('u' + index, Sum, { width });
      m.connect(child.field('data'), m.input('a' + index, uint(width)));
      m.output('y' + index, uint(width), child.field('next'));
    }
  });
  const { modules } = elaborate(Parent);
  assert.equal(visits, 2);
  assert.deepEqual(
    modules.map((m) => m.name),
    ['Sum', 'Sum_1', 'Pair']
  );
  assert.deepEqual(
    modules
      .at(-1)
      .items.filter((x) => x.op === 'instance')
      .map((x) => x.module),
    ['Sum', 'Sum', 'Sum_1']
  );
  assert.equal(
    JSON.stringify(elaborate(Parent)),
    JSON.stringify({ format: 'circt.construction.v2', top: 'Pair', modules })
  );
});

test('typed state, memory and nested control remain graph operations', () => {
  const fifo = defineModule('Buffer', (m) => {
    const clk = m.input('clk', clock());
    const rst = m.input('rst', bool());
    const data = m.input('data', uint(8));
    const addr = m.input('addr', uint(2));
    const en = m.input('en');
    const mem = m.memory('bank', uint(8), { depth: 4, initial: [5, 7, 9, 11] });
    mem.write(addr, data, { clock: clk, enable: en });
    const q = m.reg('value', uint(8), { clock: clk, reset: rst, init: 0 });
    m.when(
      en,
      () => m.connect(q, mem.read(addr)),
      () => m.connect(q, q)
    );
    m.output('result', uint(8), q);
  });
  const [block] = elaborate(fifo).modules;
  assert.deepEqual(block.items.find((x) => x.op === 'memory').initial, ['5', '7', '9', '11']);
  assert.equal(block.body[0].op, 'when');
  assert.equal(block.body[0].then[0].op, 'connect');
  for (const op of ['reg', 'read', 'write']) assert.ok(block.items.some((x) => x.op === op));
});

test('wide signed values, dynamic vector selections and flipped bundles', () => {
  const select = defineModule('Select', (m) => {
    const stream = bundle({ valid: bool(), data: vec(2, sint(130)), ready: flip(bool()) });
    const port = m.input('in_port', stream);
    m.connect(port.field('ready'), true);
    const n = m.input('n');
    const selected = port.field('data').at(n);
    const min = m.lit(-(1n << 129n), sint(130));
    m.output('y', sint(130), m.mux(port.field('valid'), selected, min));
  });
  const [mod] = elaborate(select).modules;
  assert.equal(
    mod.items.find((x) => x.op === 'literal' && x.type.kind === 'sint').value,
    String(-(1n << 129n))
  );
  assert.ok(mod.items.some((x) => x.op === 'index'));
  assert.equal(mod.items[0].type.fields[2].flip, true);
});

test('rejects unsafe constants, cross-module handles, malformed types and recursive instances', () => {
  const attempt = (fn) => () => elaborate(defineModule('Invalid', fn));
  assert.throws(
    attempt((m) => m.lit(2 ** 70)),
    /BigInt|safe integer/
  );
  assert.throws(
    attempt((m) => m.lit(8, uint(3))),
    /fit|range/
  );
  assert.throws(
    attempt((m) => m.input('x', sint(-1))),
    /width/
  );
  assert.throws(
    attempt((m) => {
      m.input('d');
      m.input('d');
    }),
    /duplicate/i
  );
  assert.throws(
    attempt((m) => m.connect(m.input('a'), 1)),
    /input|sink/
  );
  assert.throws(
    attempt((m) => m.input('a', uint(4)).bits(5, 1)),
    /width|slice/
  );
  let value;
  elaborate(
    defineModule('Other', (m) => {
      value = m.input('i');
    })
  );
  assert.throws(
    attempt((m) => m.output('q', uint(1), value)),
    /another module/
  );
  const recursive = defineModule('Cycle', (m) => m.instance('r', recursive));
  assert.throws(() => elaborate(recursive), /recursive/i);
  assert.throws(() => elaborate(Widths, { bit: 3 }), /unknown.*bit/i);
  assert.throws(
    attempt((m) => m.input('i') + 1),
    /hardware/
  );
  assert.throws(
    attempt((m) => m.input('i', 2).asClock()),
    /one bit/
  );
  assert.throws(
    attempt((m) => m.input('i', 2).asAsyncReset()),
    /one bit/
  );
  assert.throws(
    attempt((m) => m.input('i', 2).lt(m.input('x', sint(2)))),
    /signed/
  );
});

test('specialization keys distinguish BigInt parameters from data objects', () => {
  const Child = defineModule('Child', { value: 0n }, (m, { value }) =>
    m.output('q', bool(), typeof value === 'bigint')
  );
  const Parent = defineModule('Parent', (m) => {
    m.instance('a', Child, { value: 1n });
    m.instance('b', Child, { value: { bigint: '1' } });
    m.instance('c', Child, { value: 1n });
  });
  const { modules } = elaborate(Parent);
  assert.deepEqual(
    modules.map((x) => x.name),
    ['Child', 'Child_1', 'Parent']
  );
  assert.deepEqual(
    modules[2].items.map((x) => x.module),
    ['Child', 'Child_1', 'Child']
  );
});
