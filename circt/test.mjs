import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as sdk from '@circt/circt';
import * as core from '@circt/core';
import * as sim from '@circt/sim';

const manifest = name => readFile(new URL('../' + name + '/package.json', import.meta.url), 'utf8').then(JSON.parse);

test('the umbrella shares the implementation and pins both packages', async () => {
  const [pkg, compiler, simulator] = await Promise.all(['circt', 'core', 'sim'].map(manifest));
  assert.deepEqual(pkg.dependencies, {
    '@circt/core': compiler.version,
    '@circt/sim': simulator.version
  });
  assert.equal(simulator.dependencies['@circt/core'], compiler.version);
  const api = { ...core, ...sim };
  assert.deepEqual(Object.keys(sdk).sort(), Object.keys(api).sort());
  for (const [name, value] of Object.entries(api)) assert.equal(sdk[name], value);
});

test('compile and simulate a clocked register through one import', async () => {
  const bench = await readFile(new URL('../sim/register.mlir', import.meta.url));
  const bytecode = await sdk.compileMLIR(bench);
  await sdk.verify(bytecode);
  const { samples } = await sdk.simulate(bytecode);
  assert.deepEqual(samples, [{ name: 'q', value: 0n }, { name: 'q', value: 42n }]);
  await assert.rejects(sdk.simulate('invalid.module'), sdk.InvalidModule);
});
