import { graphLibrary } from '@circt/core/native';

// Keep native libraries alive until all sessions using them are released.
// close() is deterministic. The finalizer also protects a long-lived REPL.
const finalize = new FinalizationRegistry(({ api, id }) => api.release(id));

function encodeWord(value) {
  if (value === null) return null;
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (Number.isSafeInteger(value) || typeof value === 'bigint') return String(value);
  if (typeof value === 'string' && /^-?[0-9]+$/.test(value)) return value;
  throw new TypeError('expected a safe integer, boolean, BigInt, decimal string or null');
}

function count(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(name + ' must be a nonnegative integer');
  return value;
}

function word(value) {
  return value === null ? null : BigInt(value);
}
function mapValues(values, convert) {
  if (!values || Array.isArray(values) || typeof values !== 'object')
    throw new TypeError('expected named signals');
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, convert(value)]));
}
const encode = (values) => mapValues(values, encodeWord);
const decode = (values) => mapValues(values, word);

export function openGraph(graph, options) {
  return new GraphSession(graph, options);
}

/** A synchronous, stateful construction graph interpreter for Node and its REPL. */
export class GraphSession {
  #api;
  #id;
  #pending = Object.create(null);
  #description;
  #outputs;
  #inputs;

  constructor(graph, { library, registers = {}, memories = {} } = {}) {
    if (graph?.format !== 'circt.construction.v2')
      throw new TypeError('expected a circt.construction.v2 graph');
    this.#api = graphLibrary(library);
    this.#id = BigInt(
      this.#api.request(0n, { op: 'open', graph, registers: encode(registers), memories: encode(memories) })
    );
    finalize.register(this, { api: this.#api, id: this.#id }, this);
  }

  get closed() {
    return this.#id === 0n;
  }

  close() {
    if (!this.closed) {
      this.#api.release(this.#id);
      finalize.unregister(this);
      this.#id = 0n;
      this.#pending = this.#description = this.#api = undefined;
    }
  }
  [Symbol.dispose]() {
    this.close();
  }

  #check() {
    if (this.closed) throw new Error('graph session is closed');
  }
  #call(request) {
    this.#check();
    return this.#api.request(this.#id, request);
  }
  describe() {
    this.#check();
    if (!this.#description) {
      const info = this.#call({ op: 'describe' });
      for (const list of [info.signals, info.memories]) {
        list.forEach(Object.freeze);
        Object.freeze(list);
      }
      this.#description = Object.freeze(info);
    }
    return this.#description;
  }
  #portNames(direction) {
    return this.describe()
      .signals.filter((s) => s.direction === direction)
      .map((s) => s.name);
  }
  #outputNames() {
    return (this.#outputs ??= this.#portNames('output'));
  }

  /** Stage pokes together. Reading a staged design settles logic without
   * consuming a clock edge. Only commit(), step() or an explicit commit
   * vector advances sequential logic. */
  poke(name, value) {
    this.#check();
    this.#inputs ??= new Set(this.#portNames('input'));
    if (!this.#inputs.has(name)) throw new Error('unknown graph input ' + String(name));
    this.#pending[name] = encodeWord(value);
    return this;
  }
  peek(name) {
    this.#settle();
    return word(this.#call({ op: 'peek', outputs: [name] })[name]);
  }
  #settle() {
    this.#check();
    if (Object.keys(this.#pending).length) this.evaluate();
  }
  #advance(request) {
    const value = this.#call(request);
    this.#pending = Object.create(null);
    return value;
  }
  #vector({ inputs = {}, outputs = this.#outputNames(), commit = false }) {
    if (typeof commit !== 'boolean') throw new TypeError('expected a boolean commit flag');
    return { inputs: encode(inputs), commit, outputs };
  }
  run(vector = {}) {
    const request = this.#vector(vector);
    request.inputs = { ...this.#pending, ...request.inputs };
    return decode(this.#advance({ op: 'run', ...request }));
  }
  evaluate() {
    this.#advance({ op: 'run', inputs: this.#pending, commit: false });
    return this;
  }
  commit() {
    this.#advance({ op: 'run', inputs: this.#pending, commit: true });
    return this;
  }
  step(cycles = 1, clocks = 'clock') {
    this.#advance({
      op: 'step',
      inputs: this.#pending,
      cycles: count(cycles, 'cycles'),
      clocks: typeof clocks === 'string' ? [clocks] : clocks,
    });
    return this;
  }
  vectors(vectors) {
    const frames = vectors.map((v) => this.#vector(v));
    if (!frames.length) {
      this.#check();
      return [];
    }
    frames[0].inputs = { ...this.#pending, ...frames[0].inputs };
    return this.#advance({ op: 'vectors', vectors: frames }).map(decode);
  }
  batch({ inputs, outputs = this.#outputNames(), rows, commit = false }) {
    const data = rows.map((row) => row.map(encodeWord));
    this.#settle();
    return this.#call({ op: 'batch', inputs, outputs, rows: data, commit }).map((row) => row.map(word));
  }
  // Reading the queue must not evaluate a pending poke or change the clock.
  events() {
    return this.#call({ op: 'events' }).map((event) => ({ ...event, args: event.args.map(word) }));
  }

  snapshot() {
    this.#settle();
    return this.#call({ op: 'snapshot' });
  }
  restore(snapshot) {
    this.#advance({ op: 'restore', snapshot });
    return this;
  }
  reset() {
    this.#advance({ op: 'reset' });
    return this;
  }
  readRegister(path) {
    this.#settle();
    return word(this.#call({ op: 'read_register', path }));
  }
  writeRegister(path, value) {
    this.#settle();
    this.#call({ op: 'write_register', path, value: encodeWord(value) });
    return this;
  }
  readMemory(path, offset = 0, length = 1) {
    this.#settle();
    return this.#call({
      op: 'read_memory',
      path,
      offset: count(offset, 'offset'),
      count: count(length, 'length'),
    }).map(word);
  }
  writeMemory(path, values, offset = 0) {
    this.#settle();
    this.#call({
      op: 'write_memory',
      path,
      offset: count(offset, 'offset'),
      values: Array.from(values, encodeWord),
    });
    return this;
  }
}
