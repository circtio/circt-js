/// <reference lib="esnext.disposable" />
import type { ConstructionGraph, Integer, SourceLocation, VerificationKind } from '@circt/core/dsl';

/** Unknown bits are returned as null. Numeric results are lossless. */
export type Sample = bigint | null;
export interface VerificationEvent {
  kind: Exclude<VerificationKind, 'flush'>;
  path: string;
  name: string;
  message: string;
  args: Sample[];
  code: number;
  loc: SourceLocation | null;
}
export type Drive = Integer | null;
export type Drives = Record<string, Drive>;
export type Samples = Record<string, Sample>;
export interface GraphOptions {
  library?: string;
  registers?: Drives;
  memories?: Drives;
}
export interface GraphVector {
  inputs?: Drives;
  outputs?: readonly string[];
  commit?: boolean;
}
export interface GraphBatch {
  inputs: readonly string[];
  outputs?: readonly string[];
  rows: readonly (readonly Drive[])[];
  commit?: boolean;
}
export interface SignalInfo {
  readonly name: string;
  readonly width: number;
  readonly signed: boolean;
  readonly direction: 'input' | 'output' | 'internal';
}
export interface MemoryInfo {
  readonly name: string;
  readonly width: number;
  readonly signed: boolean;
  readonly depth: number;
}
export interface GraphDescription {
  readonly signals: readonly SignalInfo[];
  readonly memories: readonly MemoryInfo[];
}
export function openGraph(graph: ConstructionGraph, options?: GraphOptions): GraphSession;
export class GraphSession implements Disposable {
  constructor(graph: ConstructionGraph, options?: GraphOptions);
  readonly closed: boolean;
  close(): void;
  [Symbol.dispose](): void;
  describe(): GraphDescription;
  poke(name: string, value: Drive): this;
  peek(name: string): Sample;
  evaluate(): this;
  commit(): this;
  step(cycles?: number, clocks?: string | readonly string[]): this;
  run(vector?: GraphVector): Samples;
  vectors(vectors: readonly GraphVector[]): Samples[];
  batch(batch: GraphBatch): Sample[][];
  /** Drain the ordered verification events captured on committed edges. */
  events(): VerificationEvent[];
  snapshot(): string;
  restore(snapshot: string): this;
  reset(): this;
  readRegister(path: string): Sample;
  writeRegister(path: string, value: Drive): this;
  readMemory(path: string, offset?: number, length?: number): Sample[];
  writeMemory(path: string, values: Iterable<Drive>, offset?: number): this;
}
