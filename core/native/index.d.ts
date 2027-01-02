import type { ConstructionGraph } from '../dsl/index.js';

export interface HostOptions {
  bin?: string;
}
export type ExportTarget =
  | 'firrtl'
  | 'firrtl_mlir'
  | 'hw_mlir'
  | 'object_model'
  | 'system_verilog'
  | 'verilog_mlir'
  | 'formal'
  | 'bmc';
export interface ExportResult {
  top: string;
  text: string;
  files: string[];
}
export function requestHost<T = unknown>(operation: string, payload: unknown, options?: HostOptions): T;
export function exportGraph(
  graph: ConstructionGraph,
  target?: ExportTarget,
  options?: HostOptions & { bound?: number }
): ExportResult;
export interface GraphLibrary {
  request<T = unknown>(session: bigint, input: unknown): T;
  release(session: bigint): boolean;
}
export function graphLibrary(path?: string): GraphLibrary;
