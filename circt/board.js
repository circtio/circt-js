import { elaborate } from '@circt/core/dsl';
import { openGraph } from '@circt/sim';

export function openBoard(definition, options) {
  return openColdGraph(elaborate(definition), options);
}

// The example boards initialize undriven storage and inputs on power-up.
// Keep this policy local to the session. Normal openGraph retains unknowns.
export function openColdGraph(graph, { library, powerOn = {} } = {}) {
  const modules = new Map(graph.modules.map((module) => [module.name, module]));
  const registers = Object.create(null);
  const memories = Object.create(null);
  const visiting = new Set();
  function visit(name, prefix) {
    if (visiting.has(name)) throw new Error('Recursive instance of ' + name);
    visiting.add(name);
    const { items } = modules.get(name);
    for (const item of items) {
      const path = prefix + item.name;
      if (item.op === 'instance') visit(item.module, path + '.');
      if (item.op === 'reg' && !item.preset) {
        const initial = items[item.init];
        registers[path] = powerOn[name + '.' + item.name] ?? (initial?.op === 'literal' ? initial.value : 0);
      }
      if (item.op === 'memory' && !item.initial) memories[path] = 0;
    }
    visiting.delete(name);
  }
  visit(graph.top, '');
  const session = openGraph(graph, { library, registers, memories });
  try {
    for (const port of session.describe().signals) {
      if (port.direction === 'input') session.poke(port.name, 0);
    }
    return session;
  } catch (error) {
    session.close();
    throw error;
  }
}
