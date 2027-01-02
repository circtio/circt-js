// These are the structural types used by circt.construction.v2. An absent
// width requests FIRRTL inference. A UInt<0> is a distinct type.
const MAX_WIDTH = (1 << 24) - 1;
const FLIPPED = Symbol('flipped');

export function natural(n, name, minimum = 0, maximum = 0xffff_ffff) {
  if (!Number.isInteger(n) || n < minimum || n > maximum) {
    throw new RangeError(name + ' must be an integer in ' + minimum + '..' + maximum);
  }
  return n;
}

export function identifier(name, field = false) {
  const pattern = field ? /^[a-zA-Z0-9_$]+$/ : /^[a-zA-Z_][a-zA-Z0-9_$]*$/;
  if (typeof name !== 'string' || !pattern.test(name))
    throw new TypeError('invalid hardware name ' + String(name));
  return name;
}

function integerType(kind, width) {
  return Object.freeze(
    width === undefined
      ? { kind }
      : {
          kind,
          width: natural(width, kind + ' width', kind === 'sint' ? 1 : 0, MAX_WIDTH),
        }
  );
}
export const uint = (width) => integerType('uint', width);
export const sint = (width) => integerType('sint', width);
const BOOL = Object.freeze({ kind: 'bool' });
const CLOCK = Object.freeze({ kind: 'clock' });
const RESET = Object.freeze({ kind: 'reset' });
const ASYNC = Object.freeze({ kind: 'async_reset' });
export const bool = () => BOOL;
export const clock = () => CLOCK;
export const reset = () => RESET;
export const asyncReset = () => ASYNC;
export const analog = (width) =>
  Object.freeze({ kind: 'analog', width: natural(width, 'analog width', 1, MAX_WIDTH) });

export function asType(type) {
  if (typeof type === 'number') return uint(type);
  if (
    !type ||
    typeof type !== 'object' ||
    ![
      'uint',
      'sint',
      'bool',
      'clock',
      'reset',
      'async_reset',
      'analog',
      'vec',
      'bundle',
      'probe',
      'const',
    ].includes(type.kind)
  ) {
    throw new TypeError('expected a hardware type or unsigned bit width');
  }
  return type;
}
export const vec = (length, element) =>
  Object.freeze({
    kind: 'vec',
    length: natural(length, 'vector length', 1),
    element: asType(element),
  });
export const flip = (element) => Object.freeze({ [FLIPPED]: true, type: asType(element) });
export function bundle(fields) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields))
    throw new TypeError('expected named bundle fields');
  const entries = Object.entries(fields).map(([name, value]) =>
    Object.freeze({
      name: identifier(name, true),
      type: asType(value?.[FLIPPED] ? value.type : value),
      flip: !!value?.[FLIPPED],
    })
  );
  return Object.freeze({ kind: 'bundle', fields: Object.freeze(entries) });
}
export const decoupled = (type) => bundle({ ready: flip(bool()), valid: bool(), bits: type });

export function widthOf(type) {
  switch (type.kind) {
    case 'uint':
    case 'sint':
    case 'analog':
      return type.width;
    case 'probe':
      return widthOf(type.element);
    case 'vec': {
      const width = widthOf(type.element);
      return width == null ? undefined : type.length * width;
    }
    case 'bundle': {
      let total = 0;
      for (const { type: field } of type.fields) {
        const width = widthOf(field);
        if (width == null) return undefined;
        total += width;
      }
      return total;
    }
    default:
      return 1;
  }
}

export function integer(x) {
  if (typeof x === 'bigint') return x;
  if (typeof x === 'boolean' || Number.isSafeInteger(x)) return BigInt(x);
  if (typeof x === 'string' && /^-?[0-9]+$/.test(x)) return BigInt(x);
  throw new TypeError('expected a safe integer, decimal text or BigInt');
}

export function literal(x, type) {
  const n = integer(x);
  if (type === undefined) {
    if (typeof x === 'boolean') type = bool();
    else if (n >= 0n) type = uint(n.toString(2).length);
    else type = sint(n === -1n ? 1 : (~n).toString(2).length + 1);
  } else {
    type = asType(type);
    if (!['uint', 'sint', 'bool'].includes(type.kind))
      throw new TypeError('literal must be a UInt, SInt or Bool');
    const width = widthOf(type);
    if (width === undefined) {
      const magnitude = n < 0n ? ~n : n;
      const bits = magnitude === 0n ? 0 : magnitude.toString(2).length;
      return literal(n, type.kind === 'sint' ? sint(bits + 1) : uint(Math.max(bits, 1)));
    }
    const stored = type.kind === 'sint' ? BigInt.asIntN(width, n) : BigInt.asUintN(width, n);
    if (stored !== n) throw new RangeError(n + ' does not fit ' + type.kind + '<' + width + '>');
  }
  return { type, value: String(n) };
}

// Return the expression's local shape where known. The native builder and
// CIRCT still resolve inferred wires, aggregate directions and module ports.
export function resultType(op, args, params) {
  const [a, b, c] = args;
  const w = a.width,
    other = b?.width;
  const make = a.type.kind === 'sint' ? sint : uint;
  switch (op) {
    case 'eq':
    case 'neq':
    case 'lt':
    case 'leq':
    case 'gt':
    case 'geq':
    case 'andr':
    case 'orr':
    case 'xorr':
      return bool();
    case 'asClock':
    case 'asAsyncReset':
      if (w !== undefined && w !== 1) throw new RangeError(op + ' requires one bit');
      return op === 'asClock' ? clock() : asyncReset();
    case 'mux': {
      if (a.width !== undefined && a.width !== 1) throw new RangeError('mux condition must be one bit');
      if (b.type.kind === 'bundle' || b.type.kind === 'vec') return b.type;
      if (b.type.kind === 'bool' && c.type.kind === 'bool') return bool();
      const width = other == null || c.width == null ? undefined : Math.max(other, c.width);
      return b.type.kind === 'sint' ? sint(width) : uint(width);
    }
    case 'bits': {
      const [hi, lo] = params;
      if (hi < lo || (w !== undefined && hi >= w)) throw new RangeError('slice outside input width');
      return uint(hi - lo + 1);
    }
    case 'head':
    case 'tail':
      if (w !== undefined && params[0] > w) throw new RangeError(op + ' exceeds input width');
      return uint(op === 'head' ? params[0] : w === undefined ? undefined : w - params[0]);
    case 'asSInt':
      return sint(w);
    case 'asUInt':
    case 'not':
      return uint(w);
    case 'neg':
      return sint(w === undefined ? undefined : w + 1);
    case 'cvt':
      return sint(w === undefined ? undefined : w + Number(make === uint));
  }
  if (w === undefined || (b && other === undefined)) return make();
  switch (op) {
    case 'add':
    case 'sub':
      return make(Math.max(w, other) + 1);
    case 'add_wrap':
    case 'sub_wrap':
      return make(Math.max(w, other));
    case 'cat':
      return uint(w + other);
    case 'and':
    case 'or':
    case 'xor':
      return uint(Math.max(w, other));
    case 'mul':
      return make(w + other);
    case 'div':
      return make(w + Number(make === sint));
    case 'rem':
      return make(Math.min(w, other));
    case 'shl':
      return make(w + params[0]);
    case 'shr':
      return make(Math.max(Number(make === sint), w - params[0]));
    case 'pad':
      return make(Math.max(w, params[0]));
    case 'dshl':
      return make(w + 2 ** other - 1);
    case 'dshlw':
    case 'dshr':
      return make(w);
    default:
      throw new TypeError('unrecognized primitive ' + op);
  }
}
