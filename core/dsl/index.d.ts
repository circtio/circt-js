export type Integer = number | bigint | boolean | `${bigint}`;
export type HardwareType =
  | { readonly kind: 'uint' | 'sint' | 'analog'; readonly width?: number }
  | { readonly kind: 'bool' | 'clock' | 'reset' | 'async_reset' }
  | { readonly kind: 'vec'; readonly length: number; readonly element: HardwareType }
  | { readonly kind: 'probe'; readonly element: HardwareType; readonly writable: false }
  | { readonly kind: 'bundle'; readonly fields: readonly Field[] };
export type TypeLike = HardwareType | number;
export interface Field {
  readonly name: string;
  readonly type: HardwareType;
  readonly flip: boolean;
}
declare const flipped: unique symbol;
export interface FlippedType {
  readonly [flipped]: true;
  readonly type: HardwareType;
}
export function uint(width?: number): HardwareType;
export function sint(width?: number): HardwareType;
export function bool(): HardwareType;
export function clock(): HardwareType;
export function reset(): HardwareType;
export function asyncReset(): HardwareType;
export function analog(width: number): HardwareType;
export function vec(length: number, element: TypeLike): HardwareType;
export function flip(type: TypeLike): FlippedType;
export function bundle(fields: Record<string, TypeLike | FlippedType>): HardwareType;
export function decoupled(type: TypeLike): HardwareType;
export function widthOf(type: HardwareType): number | undefined;

export type Operand = Value | Integer;
export type Data = Operand | readonly Data[] | { readonly [field: string]: Data };
export type SourceLocation = [file: string, line: number];
export interface Operation {
  op: string;
  loc?: SourceLocation;
  [property: string]: unknown;
}
export interface HardwareModule {
  name: string;
  loc?: SourceLocation;
  public?: boolean;
  external?: unknown;
  annotations: Array<Record<string, unknown>>;
  objects: Array<Record<string, unknown>>;
  items: Operation[];
  body: Operation[];
}
export interface ConstructionGraph {
  format: 'circt.construction.v2';
  top: string;
  modules: HardwareModule[];
  layers?: Array<{ name: string; style: string }>;
}
export interface ElaborationOptions {
  top?: string;
  locations?: boolean;
  layers?: readonly string[];
  choices?: Readonly<Record<string, string>>;
}
declare const definition: unique symbol;
export interface ModuleDefinition<P extends object = Record<string, never>> {
  readonly [definition]: true;
  readonly name: string;
  readonly params: Readonly<P>;
  readonly loc?: SourceLocation;
  readonly generate: (module: ModuleBuilder, parameters: Readonly<P>) => void;
}

export function defineModule(name: string, generate: (module: ModuleBuilder) => void): ModuleDefinition;
export function defineModule<P extends object>(
  name: string,
  defaults: P,
  generate: (module: ModuleBuilder, parameters: Readonly<P>) => void
): ModuleDefinition<P>;
export function elaborate<P extends object>(
  definition: ModuleDefinition<P>,
  parameters?: Partial<P>,
  options?: ElaborationOptions
): ConstructionGraph;

export class Value {
  private constructor();
  readonly id: number;
  readonly owner: ModuleBuilder;
  readonly type: HardwareType;
  readonly width: number | undefined;
  readonly direction: 'source' | 'sink' | 'duplex' | 'bank';
  connect(source: Data): Value;
  field(name: string): Value;
  at(index: number | Value): Value;
  bits(hi: number, lo?: number): Value;
  head(n: number): Value;
  tail(n: number): Value;
  pad(n: number): Value;
  shl(n: number | Value): Value;
  shr(n: number | Value): Value;
  shlWrap(by: Value): Value;
  resize(width: number): Value;
  add(rhs: Operand): Value;
  sub(rhs: Operand): Value;
  addWrap(rhs: Operand): Value;
  subWrap(rhs: Operand): Value;
  mul(rhs: Operand): Value;
  div(rhs: Operand): Value;
  rem(rhs: Operand): Value;
  and(rhs: Operand): Value;
  or(rhs: Operand): Value;
  xor(rhs: Operand): Value;
  eq(rhs: Operand): Value;
  neq(rhs: Operand): Value;
  lt(rhs: Operand): Value;
  leq(rhs: Operand): Value;
  gt(rhs: Operand): Value;
  geq(rhs: Operand): Value;
  cat(rhs: Operand): Value;
  mux(high: Data, low: Data): Value;
  not(): Value;
  neg(): Value;
  andR(): Value;
  orR(): Value;
  xorR(): Value;
  cvt(): Value;
  asUInt(): Value;
  asSInt(): Value;
  asClock(): Value;
  asAsyncReset(): Value;
}

export interface MemoryOptions {
  depth: number;
  sync?: boolean;
  readUnderWrite?: 'old' | 'new' | 'undefined';
  initial?: readonly Data[];
  clock?: Value;
}
export interface ReadOptions {
  enable?: Operand;
  clock?: Value;
}
export interface WriteOptions extends ReadOptions {
  mask?: Value | readonly Operand[];
}
export class Memory {
  private constructor();
  readonly name: string;
  readonly type: HardwareType;
  readonly depth: number;
  readonly sync: boolean;
  read(address: Operand, options?: ReadOptions): Value;
  write(address: Operand, data: Data, options?: WriteOptions): this;
}

export interface ClockDomain {
  clock: Value;
  reset: Value;
}
export type RegisterOptions = { clock: Value; preset?: Data } & (
  | { reset: Value; init: Data }
  | { reset?: never; init?: never }
);
export type VerificationKind = 'assert' | 'assume' | 'cover' | 'printf' | 'stop' | 'flush';
export interface VerificationOptions {
  clock: Value;
  predicate?: Operand;
  enable?: Operand;
  message?: string;
  args?: readonly Operand[];
  code?: number;
}
export class ModuleBuilder {
  private constructor();
  readonly isTop: boolean;
  at<T>(file: string, line: number, fn: () => T): T;
  unique(base: string): string;
  publicModule(visible?: boolean): this;
  clocked(resetType?: HardwareType): ClockDomain;
  input(name: string, type?: TypeLike): Value;
  output(name: string, type: TypeLike, value?: Data): Value;
  wire(name: string, type: TypeLike, value?: Data): Value;
  node(name: string, source: Data): Value;
  instance<P extends object>(name: string, definition: ModuleDefinition<P>, params?: Partial<P>): Value;
  instanceChoice<P extends object>(
    name: string,
    option: string,
    base: ModuleDefinition<P>,
    alternatives: Readonly<Record<string, ModuleDefinition<P>>>,
    params?: Partial<P>
  ): Value;
  probe(name: string, value: Value): Value;
  readProbe(reference: Value): Value;
  layer(name: string, generate: () => void, options?: { style?: 'inline' | 'bind' }): void;
  reg(name: string, type: TypeLike, options: RegisterOptions): Value;
  memory(name: string, element: TypeLike, options: MemoryOptions): Memory;
  dontTouch(value: Value): Value;
  lit(value: Integer, type?: TypeLike): Value;
  value(x: Data, type?: HardwareType): Value;
  prim(op: string, operands: readonly Operand[], params?: readonly number[]): Value;
  mux(test: Operand, high: Data, low: Data): Value;
  cat(...values: Operand[]): Value;
  select(key: Operand, cases: Map<Integer, Data> | Record<string, Data>, fallback: Data): Value;
  connect(dst: Value, src: Data): Value;
  invalidate(dst: Value): void;
  when(test: Operand, active: () => void, inactive?: () => void): void;
  verify(kind: VerificationKind, name: string, options: VerificationOptions): void;
}
