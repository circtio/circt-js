import { readFileSync } from 'node:fs';
import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { definitions } from './generators.mjs';
import { openGraph } from '@circt/sim';
import { exportGraph } from '@circt/core/native';

// Only location metadata varies by source language. Check module names,
// specialization, ordering, type inference, values and wiring unchanged.
const stripLocations = (graph) =>
  JSON.parse(JSON.stringify(graph, (key, value) => (key === 'loc' ? undefined : value)));
const corpus = JSON.parse(readFileSync(process.env.CIRCT_GRAPH_VECTORS, 'utf8'));
equal(corpus.format, 'circt.graph-vectors.v1');
const graphs = definitions();
deepStrictEqual([...graphs.keys()].sort(), corpus.cases.map((c) => c.name).sort());

for (const { name, graph, vectors } of corpus.cases) {
  const generated = graphs.get(name);
  test(name + ' matches the independently elaborated Ruby graph', () => {
    deepStrictEqual(stripLocations(generated), stripLocations(graph));
    for (const module of generated.modules) {
      ok(module.items.every((i) => i.loc?.[0].endsWith('generators.mjs') && i.loc[1] > 0));
    }
  });

  if (process.env.CIRCT_HOST_BIN)
    test(name + ' compiles through the typed host', () => {
      const output = exportGraph(generated, 'firrtl');
      ok(output.text.includes('FIRRTL version 7.'));
      ok(output.text.includes('circuit ' + generated.top));
      ok(output.text.includes('generators.mjs'));
      ok(exportGraph(generated, 'hw_mlir').text.includes('hw.module'));
      ok(exportGraph(generated, 'system_verilog').text.includes('module ' + generated.top));
    });

  if (!process.env.CIRCT_GRAPH_ONLY) {
    for (const [source, design] of Object.entries({ Ruby: graph, JavaScript: generated })) {
      test(name + ' ' + source + ' graph replays ' + vectors.length + ' Ruby observations', () => {
        const dut = openGraph(design);
        try {
          const results = dut.vectors(vectors.map((v) => ({ ...v, outputs: Object.keys(v.outputs) })));
          for (const [index, { outputs }] of vectors.entries()) {
            const expected = Object.fromEntries(
              Object.entries(outputs).map(([p, v]) => [p, v === null ? null : BigInt(v)])
            );
            deepStrictEqual(results[index], expected, source + ' vector ' + index);
          }
        } finally {
          dut.close();
        }
      });
    }
  }
}
