export { requestHost, exportGraph, type HostOptions, type ExportResult, type ExportTarget } from './native/index.js';
export * from './dsl/index.js';
/** Pinned upstream toolchain release. */
export declare const RELEASE: string;
/** Rejected input, with the diagnostic from circt-opt. */
export declare class InvalidModule extends Error {}
/** Verify MLIR text or bytecode and return binary MLIR. */
export declare function compileMLIR(input: string | Uint8Array): Promise<Uint8Array>;
/** Reject if the given module fails verification. */
export declare function verify(input: string | Uint8Array): Promise<void>;
