import { widthOf, natural, identifier, sint } from './types.js';

// Expressions deliberately have no implicit numeric value. JS operators
// would silently lose precision or turn multi-bit conditions into booleans.
export class Value {
  constructor(owner, id, type, direction = 'source', root = id) {
    this.owner = owner;
    this.id = id;
    this.type = type;
    this.direction = direction;
    this.root = root;
    Object.freeze(this);
  }

  get width() {
    return widthOf(this.type);
  }
  [Symbol.toPrimitive]() {
    throw new TypeError('use hardware methods such as .add(), .eq() and .and()');
  }
  connect(source) {
    return this.owner.connect(this, source);
  }
  field(name) {
    identifier(name, true);
    const field = this.type.fields?.find((f) => f.name === name);
    if (!field) throw new TypeError('unknown field ' + name);
    let flow = this.direction;
    if (field.flip && flow !== 'duplex') flow = flow === 'sink' ? 'source' : 'sink';
    return this.owner.append({ op: 'field', arg: this.id, name }, field.type, flow, this.root);
  }

  at(index) {
    if (this.type.kind !== 'vec') throw new TypeError('expected a vector');
    const item =
      index instanceof Value
        ? { op: 'index', arg: this.id, by: this.owner.value(index).id }
        : { op: 'at', arg: this.id, index: natural(index, 'vector index', 0, this.type.length - 1) };
    return this.owner.append(item, this.type.element, this.direction, this.root);
  }

  bits(hi, lo = hi) {
    return this.owner.prim('bits', [this], [hi, lo]);
  }
  head(n) {
    return this.owner.prim('head', [this], [n]);
  }
  tail(n) {
    return this.owner.prim('tail', [this], [n]);
  }
  pad(n) {
    return this.owner.prim('pad', [this], [n]);
  }
  shl(n) {
    return n instanceof Value ? this.owner.prim('dshl', [this, n]) : this.owner.prim('shl', [this], [n]);
  }
  shr(n) {
    return n instanceof Value ? this.owner.prim('dshr', [this, n]) : this.owner.prim('shr', [this], [n]);
  }
  shlWrap(by) {
    return this.owner.prim('dshlw', [this, by]);
  }
  resize(width) {
    natural(width, 'width', this.type.kind === 'sint' ? 1 : 0);
    if (this.width == null) throw new TypeError('cannot resize before the input width is known');
    if (this.width === width) return this;
    if (this.width < width) return this.pad(width);
    const result = this.tail(this.width - width);
    return this.type.kind === 'sint' ? result.asSInt() : result;
  }

  add(b) {
    return this.owner.prim('add', [this, b]);
  }
  sub(b) {
    return this.owner.prim('sub', [this, b]);
  }
  addWrap(b) {
    return this.owner.prim('add_wrap', [this, b]);
  }
  subWrap(b) {
    return this.owner.prim('sub_wrap', [this, b]);
  }
  mul(b) {
    const signed = this.type.kind === 'sint';
    if (b instanceof Value && signed !== (b.type.kind === 'sint')) {
      const rhs = this.owner.value(b);
      return (signed ? this : this.cvt())
        .mul(signed ? rhs.cvt() : rhs)
        .tail(1)
        .asSInt();
    }
    return this.owner.prim('mul', [this, b]);
  }
  #divide(op, b) {
    const signed = this.type.kind === 'sint';
    const rhs = this.owner.value(b, signed ? sint() : undefined);
    const result = this.owner.prim(op, [this, rhs]);
    // Match the frontend contract even on targets whose raw div or rem
    // primitive returns an unknown word for a zero divisor.
    const guarded = rhs.orR().mux(result, this.owner.lit(0, result.type));
    return op === 'rem' && !signed && this.width != null && guarded.width != null
      ? guarded.resize(this.width)
      : guarded;
  }
  div(b) {
    return this.#divide('div', b);
  }
  rem(b) {
    return this.#divide('rem', b);
  }
  #bitwise(op, ...args) {
    const result = this.owner.prim(op, [this, ...args]);
    return this.type.kind === 'sint' ? result.asSInt() : result;
  }
  and(b) {
    return this.#bitwise('and', b);
  }
  or(b) {
    return this.#bitwise('or', b);
  }
  xor(b) {
    return this.#bitwise('xor', b);
  }
  eq(b) {
    return this.owner.prim('eq', [this, b]);
  }
  neq(b) {
    return this.owner.prim('neq', [this, b]);
  }
  lt(b) {
    return this.owner.prim('lt', [this, b]);
  }
  leq(b) {
    return this.owner.prim('leq', [this, b]);
  }
  gt(b) {
    return this.owner.prim('gt', [this, b]);
  }
  geq(b) {
    return this.owner.prim('geq', [this, b]);
  }
  cat(b) {
    return this.owner.prim('cat', [this, b]);
  }
  mux(high, low) {
    return this.owner.mux(this, high, low);
  }
  not() {
    return this.#bitwise('not');
  }
  neg() {
    return this.owner.prim('neg', [this]);
  }
  andR() {
    return this.owner.prim('andr', [this]);
  }
  orR() {
    return this.owner.prim('orr', [this]);
  }
  xorR() {
    return this.owner.prim('xorr', [this]);
  }
  cvt() {
    return this.owner.prim('cvt', [this]);
  }
  asUInt() {
    return this.owner.prim('asUInt', [this]);
  }
  asSInt() {
    return this.owner.prim('asSInt', [this]);
  }
  asClock() {
    return this.owner.prim('asClock', [this]);
  }
  asAsyncReset() {
    return this.owner.prim('asAsyncReset', [this]);
  }
}
