import {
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
