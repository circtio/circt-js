import { openBoard, openColdGraph } from '@circt/circt/board';
import {
  defineModule,
  elaborate,
  uint,
  openGraph,
  exportGraph,
  type ConstructionGraph,
  compileMLIR,
  verify,
  simulate,
  InvalidModule,
  RELEASE,
  type SimulationOptions,
  type SimulationResult,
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
const instrumented = defineModule('Instrumented', (m) => {
  const unit = m.instanceChoice('unit', 'Mode', adder, { Wide: adder }, { width: 129 });
  const tap = m.probe('tap', unit.field('y'));
  const { clock } = m.clocked();
  m.layer('Log', () => m.verify('printf', 'watch', { clock, args: [m.readProbe(tap)] }));
});
elaborate(instrumented, {}, { choices: { Mode: 'Wide' }, layers: ['Log'] });
const emitted: string = exportGraph(design, 'firrtl').text;
using session = openGraph(design);
for (const event of session.events()) {
  const word: bigint | null | undefined = event.args.at(0);
  const filename: string | undefined = event.loc?.[0];
}
const observed: bigint | null = session
  .poke('a', 1n << 127n)
  .evaluate()
  .peek('y');
// @ts-expect-error Unknown parameter.
elaborate(adder, { bits: 4 });
// @ts-expect-error Wide drives use BigInt or decimal text.
session.poke('a', '1.5');
using board = openBoard(adder);
using cold = openColdGraph(design, { powerOn: { 'Adder.sum': 0n } });
