import { asType, literal, natural, uint, widthOf } from './types.js';

// One named bank per aggregate leaf keeps independent write masks explicit.
export class Memory {
  constructor(m, name, element, { depth, sync = false, readUnderWrite = 'undefined', initial, clock } = {}) {
    this.module = m;
    this.name = name;
    this.type = asType(element);
    this.depth = natural(depth, 'memory depth', 1);
    this.clock = clock;
    this.sync = sync;
    this.banks = [];
    if (
      typeof sync !== 'boolean' ||
      !(sync ? ['old', 'new', 'undefined'] : ['undefined']).includes(readUnderWrite)
    ) {
      throw new TypeError('invalid read-under-write mode');
    }
    if (initial !== undefined && (!Array.isArray(initial) || initial.length !== depth)) {
      throw new RangeError('expected ' + depth + ' initial words in ' + name);
    }
    const collect = (path, type) => {
      if (type.kind === 'vec') {
        for (let i = 0; i < type.length; ++i) collect([...path, i], type.element);
      } else if (type.kind === 'bundle') {
        for (const f of type.fields) {
          if (f.flip) throw new TypeError('memory elements must be passive');
          collect([...path, f.name], f.type);
        }
      } else {
        if (!['uint', 'sint', 'bool'].includes(type.kind) || !widthOf(type))
          throw new TypeError('memory requires a sized scalar element');
        const key = [name, ...path].join('_');
        const item = { op: 'memory', name: key, type, depth, sync, read_under_write: readUnderWrite };
        if (initial)
          item.initial = initial.map(
            (word) =>
              literal(
                path.reduce((v, k) => v[k], word),
                type
              ).value
          );
        const bank = m.declare(item, type, 'bank');
        this.banks.push({ path, id: bank.id, type });
      }
    };
    collect([], this.type);
  }

  port(address, { enable = true, clock = this.clock }, writing) {
    const m = this.module;
    const addr = m.value(address, uint(Math.max(1, Math.ceil(Math.log2(this.depth)))));
    if (!['uint', 'bool'].includes(addr.type.kind)) throw new TypeError('memory address must be unsigned');
    const active = m.condition(enable);
    const clk = clock == null && !writing && !this.sync ? m.lit(false).asClock() : m.clockValue(clock);
    return { addr: addr.id, enable: active.id, clock: clk.id };
  }

  read(address, options = {}) {
    const port = this.port(address, options, false);
    const m = this.module;
    const leaf = (b) => m.append({ op: 'read', memory: b.id, ...port }, b.type);
    if (this.banks.length === 1 && !this.banks[0].path.length) return leaf(this.banks[0]);
    const out = m.wire(m.unique(this.name + '_read'), this.type);
    for (const bank of this.banks) m.connect(select(out, bank.path), leaf(bank));
    return out;
  }

  write(address, data, options = {}) {
    const m = this.module;
    const port = this.port(address, options, true);
    const mask = options.mask;
    if (mask !== undefined && this.type.kind !== 'vec') throw new TypeError('a memory mask needs a vector');
    if (mask !== undefined && (mask.type?.length ?? mask.length) !== this.type.length) {
      throw new RangeError('expected one mask bit per vector element');
    }
    const word = m.value(data, this.type);
    for (const b of this.banks) {
      let enable = port.enable;
      if (mask !== undefined) {
        const bit = m.condition(mask.at(b.path[0]));
        enable = m.values[enable].and(bit).id;
      }
      const value = select(word, b.path);
      m.append({ op: 'write', memory: b.id, ...port, enable, data: value.id });
    }
    return this;
  }
}

function select(value, path) {
  return path.reduce((v, k) => (typeof k === 'number' ? v.at(k) : v.field(k)), value);
}
