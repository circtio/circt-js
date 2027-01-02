import {
  defineModule, elaborate, uint, openGraph, exportGraph, type ConstructionGraph,
  compileMLIR, verify, simulate, InvalidModule, RELEASE,
  type SimulationOptions, type SimulationResult
} from '@circt/circt';

const version: string = RELEASE;
const options: SimulationOptions = { entry: 'main', timeoutMs: 30000 };

async function run(input: string | Uint8Array): Promise<bigint[]> {
  try {
    const bytes: Uint8Array = await compileMLIR(input);
    await verify(bytes);
    const result: SimulationResult = await simulate(bytes, options);
    return result.samples.map(({ value }) => value);
  } catch (error) {
    if (error instanceof InvalidModule) console.error(version, error.message);
    throw error;
  }
}

// @ts-expect-error The timeout is measured in milliseconds, not a string.
simulate('invalid', { timeoutMs: '30s' });

const adder = defineModule('Add', { width: 8 }, (m, { width }) => {
  const a = m.input('a', uint(width));
  m.output('y', width, a.addWrap(1));
});
const design: ConstructionGraph = elaborate(adder, { width: 129 });
const emitted: string = exportGraph(design, 'firrtl').text;
using session = openGraph(design);
const observed: bigint | null = session.poke('a', 1n << 127n).evaluate().peek('y');
// @ts-expect-error Unknown parameter.
elaborate(adder, { bits: 4 });
// @ts-expect-error Wide drives use BigInt or decimal text.
session.poke('a', '1.5');
