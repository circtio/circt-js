import {
  asType,
  bool,
  clock,
  identifier,
  integer,
  literal,
  natural,
  reset,
  resultType,
  sint,
  uint,
} from './types.js';
import { Value } from './value.js';
import { Memory } from './memory.js';

const here = new URL('.', import.meta.url).href;
function caller() {
  // Only retain the caller's file and line. Explicit source sites also work
  // when the JS engine doesn't expose stack frames (e.g. generated modules).
  for (const line of (new Error().stack ?? '').split('\n').slice(1)) {
    const match = line.match(/(?:\(|at |@)((?:file:|https?:|\/|[a-zA-Z]:\\).*?):(\d+):\d+\)?$/);
    if (!match || match[1].startsWith(here)) continue;
    let path = match[1];
    if (path.startsWith('file:')) {
      path = decodeURIComponent(new URL(path).pathname);
      const base = globalThis.process?.cwd?.()?.replaceAll('\\', '/');
      if (base && path.startsWith(base + '/')) path = path.slice(base.length + 1);
    }
    // Node labels evaluated input [evalN]. FIRRTL uses brackets as source
    // delimiters. A REPL frame has no file to include in a source map.
    if (/[\[\]\\\u0000-\u001f]/.test(path)) continue;
    return [path, Number(match[2])];
  }
}

const unary = new Set([
  'asUInt',
  'asSInt',
  'asClock',
  'asAsyncReset',
  'not',
  'neg',
  'cvt',
  'andr',
  'orr',
  'xorr',
]);
const binary = new Set([
  'add',
  'add_wrap',
  'sub',
  'sub_wrap',
  'mul',
  'div',
  'rem',
  'eq',
  'neq',
  'lt',
  'gt',
  'geq',
  'leq',
  'and',
  'or',
  'xor',
  'cat',
  'dshl',
  'dshlw',
  'dshr',
]);
const constant = new Set(['bits', 'shl', 'shr', 'pad', 'head', 'tail']);
const nameTag = Symbol('definition');

export function defineModule(name, params, generate) {
  identifier(name);
  if (typeof params === 'function') {
    generate = params;
    params = {};
  }
  if (typeof generate !== 'function' || params == null || typeof params !== 'object' || Array.isArray(params)) {
    throw new TypeError('expected a parameter object and synchronous hardware generator');
  }
  for (const key of Object.keys(params)) identifier(key);
  return Object.freeze({
    [nameTag]: true,
    name,
    params: Object.freeze({ ...params }),
    generate,
    loc: caller(),
  });
}

function keyFor(params) {
  // Preserve key order, which a generator may use for port order. Tag
  // BigInts outside the JSON grammar so no user object can alias them.
  const stack = new Set();
  function encode(value) {
    if (typeof value === 'bigint') return String(value) + 'n';
    if (typeof value === 'number' && !Number.isSafeInteger(value))
      throw new TypeError('hardware parameters require safe integers or BigInt');
    if (value === null || ['number', 'string', 'boolean'].includes(typeof value)) return JSON.stringify(value);
    if (
      typeof value !== 'object' ||
      (!Array.isArray(value) && ![null, Object.prototype].includes(Object.getPrototypeOf(value)))
    ) {
      throw new TypeError('expected serializable hardware parameters');
    }
    if (stack.has(value)) throw new TypeError('circular hardware parameters');
    stack.add(value);
    const key = Array.isArray(value)
      ? '[' + Array.from(value, encode).join(',') + ']'
      : '{' +
        Object.entries(value)
          .map(([k, v]) => JSON.stringify(k) + ':' + encode(v))
          .join(',') +
        '}';
    stack.delete(value);
    return key;
  }
  return encode(params);
}

export function elaborate(definition, parameters = {}, options = {}) {
  if (definition?.[nameTag] !== true) throw new TypeError('expected a module generator');
  if (
    options.layers != null &&
    (!Array.isArray(options.layers) || options.layers.some((p) => typeof p !== 'string'))
  )
    throw new TypeError('expected an array of layer names');
  if (options.choices != null && (typeof options.choices !== 'object' || Array.isArray(options.choices)))
    throw new TypeError('expected named choices');
  const top = identifier(options.top ?? definition.name);
  const used = new Set([top]),
    built = new Map(),
    modules = [],
    layers = new Map();
  const enabled = options.layers == null ? undefined : Array.from(options.layers);
  const selected = new Map(Object.entries(options.choices ?? {}));
  const controls = { enabled, selected, available: new Set(), layers, options: new Set() };
  function build(def, overrides, root = false) {
    if (def?.[nameTag] !== true) throw new TypeError('expected a module generator');
    if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides))
      throw new TypeError('expected module parameters');
    for (const k of Object.keys(overrides)) {
      if (!Object.hasOwn(def.params, k)) throw new TypeError('unknown parameter ' + k + ' for ' + def.name);
    }
    const params = Object.freeze({ ...def.params, ...overrides });
    const key = keyFor(params);
    if (!built.has(def)) built.set(def, new Map());
    const instances = built.get(def);
    if (instances.has(key)) {
      if (instances.get(key) === null) throw new Error('recursive instance of ' + def.name);
      return instances.get(key);
    }
    instances.set(key, null);
    let name = root ? top : def.name;
    if (!root) {
      for (let i = 1; used.has(name); ++i) name = def.name + '_' + i;
      used.add(name);
    }
    const m = new ModuleBuilder(name, build, options.locations !== false, controls, root);
    if (m.locations && def.loc) m.block.loc = def.loc;
    const result = def.generate(m, params);
    if (result && typeof result.then === 'function')
      throw new TypeError('hardware generators must be synchronous');
    if (!m.block.external) {
      for (const [k, v] of Object.entries(params)) {
        if (['boolean', 'number', 'bigint'].includes(typeof v)) {
          m.block.annotations.push({ kind: 'parameter', name: k, value: integer(v).toString() });
        }
      }
    }
    m.closed = true;
    modules.push(m.block);
    instances.set(key, m.block);
    return m.block;
  }
  build(definition, parameters, true);
  for (const path of enabled ?? []) {
    if (!controls.available.has(path)) throw new TypeError('unknown layer ' + path);
  }
  for (const option of selected.keys()) {
    if (!controls.options.has(option)) throw new TypeError('unknown choice option ' + option);
  }
  const graph = { format: 'circt.construction.v2', top, modules };
  if (layers.size) graph.layers = Array.from(layers, ([name, style]) => ({ name, style }));
  return graph;
}

export class ModuleBuilder {
  constructor(name, build, locations, controls, isTop) {
    this.block = { name, public: true, external: null, objects: [], annotations: [], items: [], body: [] };
    this.body = this.block.body;
    this.build = build;
    this.locations = locations;
    this.isTop = isTop;
    this.controls = controls;
    this.values = [];
    this.names = new Set();
    this.closed = false;
  }

  at(file, line, fn) {
    if (typeof file !== 'string' || !file || /[\[\]\\\u0000-\u001f]/.test(file))
      throw new TypeError('invalid source file');
    const previous = this.site;
    this.site = [file, natural(line, 'line', 1)];
    try {
      return fn();
    } finally {
      this.site = previous;
    }
  }

  record(item, target) {
    if (this.closed) throw new Error('cannot edit a module after elaboration');
    if (this.locations) {
      const site = this.site ?? caller();
      if (site) item.loc = site;
    }
    target.push(item);
  }

  unique(base) {
    let name = identifier(base);
    for (let i = 1; this.names.has(name); ++i) name = base + '_' + i;
    return name;
  }

  append(item, type, direction, root) {
    const id = this.block.items.length;
    const value = type ? new Value(this, id, type, direction, root) : undefined;
    this.record(item, this.block.items);
    this.values.push(value);
    return value;
  }

  declare(item, type, direction) {
    identifier(item.name);
    if (this.names.has(item.name)) throw new Error('duplicate name ' + item.name + ' in ' + this.block.name);
    this.names.add(item.name);
    return this.append(item, type, direction);
  }

  publicModule(visible = true) {
    if (this.closed) throw new Error('cannot edit a module after elaboration');
    if (typeof visible !== 'boolean') throw new TypeError('expected a visibility flag');
    if (visible) this.block.public = true;
    else delete this.block.public;
    return this;
  }

  // An unspecified child reset inherits the parent domain through FIRRTL.
  // Independently elaborated tops use a synchronous reset by default.
  clocked(resetType) {
    if (resetType === undefined || resetType.kind === 'reset') this.publicModule(false);
    return {
      clock: this.input('clock', clock()),
      reset: this.input('reset', resetType ?? (this.isTop ? bool() : reset())),
    };
  }

  input(name, type = bool()) {
    type = asType(type);
    return this.declare({ op: 'input', name, type }, type, 'source');
  }
  output(name, type = bool(), value) {
    type = asType(type);
    const port = this.declare({ op: 'output', name, type }, type, 'sink');
    if (value !== undefined) this.connect(port, value);
    return port;
  }
  wire(name, type, value) {
    type = asType(type);
    const wire = this.declare({ op: 'wire', name, type }, type, 'duplex');
    if (value !== undefined) this.connect(wire, value);
    return wire;
  }
  node(name, arg) {
    const value = this.value(arg);
    return this.declare({ op: 'node', name, arg: value.id }, value.type, 'source');
  }
  instance(name, generator, params = {}) {
    const child = this.build(generator, params);
    const fields = child.items
      .filter((x) => x.op === 'input' || x.op === 'output')
      .map((x) => ({ name: x.name, type: x.type, flip: x.op === 'input' }));
    return this.declare({ op: 'instance', name, module: child.name }, { kind: 'bundle', fields }, 'source');
  }
  instanceChoice(name, option, base, alternatives, params = {}) {
    identifier(option);
    const { options, selected } = this.controls;
    options.add(option);
    const names = Object.keys(alternatives);
    if (!names.length) throw new TypeError('supply at least one choice for ' + option);
    for (const key of names) identifier(key);
    if (selected.has(option)) {
      const key = selected.get(option);
      if (!names.includes(key)) throw new TypeError('unknown choice ' + option + '.' + key);
      return this.instance(name, alternatives[key], params);
    }
    const unit = this.instance(name, base, params);
    const choices = Object.fromEntries(names.map((key) => [key, this.build(alternatives[key], params).name]));
    Object.assign(this.block.items[unit.id], { op: 'choice', option, choices });
    return unit;
  }

  probe(name, value) {
    if (this.body !== this.block.body) throw new TypeError('define a probe at module scope');
    const src = this.value(value);
    const type = Object.freeze({ kind: 'probe', element: src.type, writable: false });
    const tap = this.wire(name, type);
    const ref = this.append({ op: 'probe', arg: src.id, writable: false }, type);
    this.record({ op: 'define', dst: tap.id, src: ref.id }, this.body);
    return tap;
  }
  readProbe(reference) {
    const tap = this.value(reference);
    if (tap.type.kind !== 'probe') throw new TypeError('expected a probe reference');
    return this.append({ op: 'read_probe', arg: tap.id }, tap.type.element);
  }

  reg(name, type, { clock, reset, init, preset } = {}) {
    type = asType(type);
    const item = { op: 'reg', name, type, clock: this.clockValue(clock).id };
    if ((reset == null) !== (init == null))
      throw new TypeError('register reset and init must be supplied together');
    if (reset != null) {
      item.reset = this.condition(reset).id;
      item.init = this.value(init, type).id;
    }
    if (preset != null) item.preset = flatten(preset, type);
    return this.declare(item, type, 'duplex');
  }
  memory(name, type, options) {
    return new Memory(this, name, type, options);
  }
  dontTouch(value) {
    const item = value instanceof Value && this.block.items[this.value(value).id];
    if (!item || !['input', 'output', 'node', 'wire', 'reg', 'instance'].includes(item.op)) {
      throw new TypeError('name an expression before annotating it');
    }
    this.block.annotations.push({ kind: 'dont_touch', signal: item.name });
    return value;
  }

  lit(value, type) {
    const item = { op: 'literal', ...literal(value, type) };
    return this.append(item, item.type);
  }
  value(x, type) {
    if (x instanceof Value) {
      if (x.owner !== this || this.values[x.id] !== x) throw new Error('value belongs to another module');
      if (x.direction === 'bank') throw new TypeError('read memory through its ports');
      return x;
    }
    if (type && ['bundle', 'vec'].includes(type.kind)) {
      const wire = this.wire(this.unique('_value'), type);
      for (const [key, field] of contents(x, type)) {
        this.connect(type.kind === 'vec' ? wire.at(key) : wire.field(key), field);
      }
      return wire;
    }
    return this.lit(x, type);
  }
  clockValue(x) {
    if (x == null) throw new TypeError('clock required');
    const v = this.value(x);
    if (v.type.kind !== 'clock') throw new TypeError('a clock port or asClock() is required');
    return v;
  }
  condition(x) {
    const v = this.value(x, bool());
    if (v.width !== undefined && v.width !== 1) throw new TypeError('condition must be one bit');
    return v;
  }

  prim(name, operands, params = []) {
    const count = unary.has(name) || constant.has(name) ? 1 : binary.has(name) ? 2 : name === 'mux' ? 3 : 0;
    if (
      !count ||
      count !== operands.length ||
      params.length !== (name === 'bits' ? 2 : Number(constant.has(name)))
    ) {
      throw new TypeError('invalid operands or parameters for ' + name);
    }
    for (const param of params) natural(param, name + ' parameter');
    const arithmetic = binary.has(name) && !['cat', 'dshl', 'dshlw', 'dshr'].includes(name);
    const first = this.value(operands[0]);
    const hint = arithmetic && first.type.kind === 'sint' ? sint() : undefined;
    const args = [first, ...operands.slice(1).map((x) => this.value(x, hint))];
    if (arithmetic && (first.type.kind === 'sint') !== (args[1].type.kind === 'sint')) {
      throw new TypeError('cast signed and unsigned operands to a common type before ' + name);
    }
    const type = resultType(name, args, params);
    const signed = (name === 'add_wrap' || name === 'sub_wrap') && type.kind === 'sint';
    return this.append({ op: 'prim', name, args: args.map((a) => a.id), params: [...params], signed }, type);
  }
  mux(test, high, low) {
    const cond = this.condition(test);
    const a = this.value(high, low instanceof Value ? low.type : undefined);
    const b = this.value(low, high instanceof Value ? high.type : undefined);
    return this.prim('mux', [cond, a, b]);
  }
  cat(...values) {
    if (!values.length) throw new TypeError('cat requires at least one value');
    return values.map((x) => this.value(x)).reduce((a, b) => a.cat(b));
  }
  select(key, cases, fallback) {
    key = this.value(key);
    const entries = cases instanceof Map ? [...cases] : Object.entries(cases);
    return entries.reduceRight(
      (other, [number, value]) => this.mux(key.eq(this.lit(number, key.type)), value, other),
      this.value(fallback)
    );
  }

  sink(dst) {
    if (!(dst instanceof Value) || this.value(dst).direction === 'source')
      throw new TypeError('expected a writable sink');
    return dst;
  }
  connect(dst, src) {
    const target = this.sink(dst);
    const value = this.value(src, target.type);
    this.record({ op: 'connect', dst: target.id, src: value.id }, this.body);
    return target;
  }
  invalidate(dst) {
    this.record({ op: 'invalidate', dst: this.sink(dst).id }, this.body);
  }
  statements(fn) {
    const outer = this.body;
    this.body = [];
    try {
      const result = fn();
      if (result && typeof result.then === 'function')
        throw new TypeError('expected synchronous hardware statements');
      return this.body;
    } finally {
      this.body = outer;
    }
  }
  when(test, then, otherwise) {
    const statement = { op: 'when', cond: this.condition(test).id, then: this.statements(then) };
    statement.otherwise = otherwise ? this.statements(otherwise) : [];
    this.record(statement, this.body);
  }
  layer(name, generate, { style = 'inline' } = {}) {
    identifier(name);
    if (!['inline', 'bind'].includes(style)) throw new TypeError('invalid layer style ' + style);
    const { layers, available, enabled } = this.controls;
    const parent = this.activeLayer;
    const path = parent ? parent + '.' + name : name;
    available.add(path);
    if (enabled && !enabled.some((p) => p === path || p.startsWith(path + '.') || path.startsWith(p + '.')))
      return;
    if (layers.has(path) && layers.get(path) !== style) throw new TypeError('conflicting layer ' + path);
    layers.set(path, style);
    this.activeLayer = path;
    try {
      const body = this.statements(generate);
      if (body.length) this.record({ op: 'layer', name, body }, this.body);
    } finally {
      this.activeLayer = parent;
    }
  }
  verify(kind, name, { clock, predicate, enable = true, message = '', args = [], code = 0 }) {
    identifier(name);
    if (!['assert', 'assume', 'cover', 'printf', 'stop', 'flush'].includes(kind))
      throw new TypeError('invalid verification operation');
    const item = {
      op: 'verify',
      kind,
      name,
      clock: this.clockValue(clock).id,
      enable: this.condition(enable).id,
      message,
      args: args.map((x) => this.value(x).id),
      code: natural(code, 'exit code', 0, 255),
    };
    if (['assert', 'assume', 'cover'].includes(kind)) item.predicate = this.condition(predicate).id;
    this.record(item, this.body);
  }
}

function contents(data, type) {
  if (type.kind === 'vec') {
    if (!Array.isArray(data) || data.length !== type.length) throw new TypeError('incorrect vector length');
    return data.map((v, i) => [i, v, type.element]);
  }
  if (!data || typeof data !== 'object' || Object.keys(data).length !== type.fields.length) {
    throw new TypeError('expected all bundle fields');
  }
  return type.fields.map(({ name, type }) => [name, data[name], type]);
}

function flatten(data, type) {
  if (['bundle', 'vec'].includes(type.kind)) return contents(data, type).flatMap(([, v, t]) => flatten(v, t));
  return [literal(data, type).value];
}
