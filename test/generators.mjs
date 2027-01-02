// Independent JavaScript definitions for the circt-rb graph vector suite.
import { defineModule, elaborate, uint, sint, bool, bundle, vec } from '@circt/core/dsl';

const byte = uint(8);

export const Widths = defineModule('Widths', { bits: 8 }, (m, { bits }) => {
  const a = m.input('a', uint(bits));
  const b = m.input('b', uint(bits));
  const wrapped = m.output('wrapped', uint());
  const full = m.output('full', uint());
  m.connect(wrapped, a.addWrap(b));
  m.connect(full, a.add(b));
});

export const Mux = defineModule('Mux', (m) => {
  const select = m.input('select');
  const a = m.input('a', byte);
  const b = m.input('b', byte);
  const y = m.output('y', byte);
  y.connect(select.mux(a, b));
});

export const Counter = defineModule('Counter', (m) => {
  const domain = m.clocked();
  const enable = m.input('enable');
  const count = m.output('count', uint(4));
  const state = m.reg('state', uint(4), { ...domain, init: 0 });
  m.when(enable, () => state.connect(state.addWrap(1)));
  count.connect(state);
});

export const Register = defineModule('Register', (m) => {
  const domain = m.clocked();
  const d = m.input('d', byte);
  const q = m.output('q', byte);
  const saved = m.reg('saved', byte, { ...domain, preset: 165, init: 2 });
  saved.connect(d);
  q.connect(saved);
});

export const Nested = defineModule('Nested', (m) => {
  const domain = m.clocked();
  const data = m.input('data', vec(2, byte));
  const result = m.output('result', vec(2, byte));
  for (const [i, name] of ['left', 'right'].entries()) {
    const child = m.instance(name, Register);
    child.field('clock').connect(domain.clock);
    child.field('reset').connect(domain.reset);
    child.field('d').connect(data.at(i));
    result.at(i).connect(child.field('q'));
  }
});

export const Aggregate = defineModule('Aggregate', (m) => {
  const packet = m.input('packet', bundle({ valid: bool(), words: vec(3, byte) }));
  const index = m.input('index', uint(2));
  const result = m.output('result', bundle({ valid: bool(), data: byte }));
  result.field('valid').connect(packet.field('valid'));
  result.field('data').connect(packet.field('valid').mux(packet.field('words').at(index), m.lit(0)));
});

export const RAM = defineModule('RAM', { initialized: false }, (m, { initialized }) => {
  const { clock } = m.clocked();
  const address = m.input('address', uint(2));
  const data = m.input('data', byte);
  const write = m.input('write');
  const q = m.output('q', byte);
  const bank = m.memory('bank', byte, { clock, depth: 4, initial: initialized ? [3, 5, 8, 13] : undefined });
  bank.write(address, data, { enable: write });
  q.connect(bank.read(address));
});

export const SyncRAM = defineModule('SyncRAM', (m) => {
  const { clock } = m.clocked();
  const address = m.input('address', uint(2));
  const target = m.input('target', uint(2));
  const data = m.input('data', byte);
  const enable = m.input('enable');
  const write = m.input('write');
  const modes = ['old', 'new', 'undefined'];
  const q = modes.map((mode) => m.output('q_' + mode, byte));
  for (const [i, mode] of modes.entries()) {
    const bank = m.memory('bank_' + mode, byte, { clock, depth: 4, sync: true, readUnderWrite: mode });
    bank.write(target, data, { enable: write });
    q[i].connect(bank.read(address, { enable }));
  }
});

export const SignedWide = defineModule('SignedWide', (m) => {
  const lhs = m.input('lhs', sint(65));
  const rhs = m.input('rhs', sint(65));
  const unsigned = m.input('unsigned_data', uint(129));
  const sum = m.output('sum', sint(66));
  const wrapped = m.output('wrapped', sint(65));
  const less = m.output('less');
  const wide = m.output('wide', uint(130));
  sum.connect(lhs.add(rhs));
  wrapped.connect(lhs.addWrap(rhs));
  less.connect(lhs.lt(rhs));
  wide.connect(unsigned.add(1));
});

export function definitions() {
  const cases = new Map();
  for (const bits of [1, 3, 8, 17, 65, 129]) cases.set('widths_' + bits, elaborate(Widths, { bits }));
  cases.set('signed_wide', elaborate(SignedWide));
  cases.set('mux', elaborate(Mux));
  cases.set('counter', elaborate(Counter));
  cases.set('register', elaborate(Register));
  cases.set('nested', elaborate(Nested));
  cases.set('aggregate', elaborate(Aggregate));
  cases.set('ram_uninitialized', elaborate(RAM));
  cases.set('ram_initialized', elaborate(RAM, { initialized: true }));
  cases.set('sync_ram', elaborate(SyncRAM));
  return cases;
}
