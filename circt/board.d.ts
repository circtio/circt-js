import type { ConstructionGraph, Integer, ModuleDefinition } from '@circt/core/dsl';
import type { GraphSession } from '@circt/sim';

export interface BoardOptions {
  library?: string;
  /** Simulation startup values keyed by module.register, applied in each instance. */
  powerOn?: Readonly<Record<string, Integer>>;
}

export function openBoard<P extends object>(definition: ModuleDefinition<P>, options?: BoardOptions): GraphSession;
export function openColdGraph(graph: ConstructionGraph, options?: BoardOptions): GraphSession;
