import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve through the actual npm archives, outside the workspaces. Overrides
// supply the unpublished tarballs without making them direct dependencies.
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'circt-client-'));
const run = (cmd, args, cwd = dir) => execFileSync(cmd, args, { cwd, encoding: 'utf8' });
try {
  // On release runners test the same files on every OS, without rebuilding.
  const source = process.env.CIRCT_SDK_ARCHIVES;
  const packed = source
    ? JSON.parse(readFileSync(join(source, 'packages.json'), 'utf8'))
    : Object.values(JSON.parse(run('npm', [
        'pack', '--workspaces', '--offline', '--ignore-scripts', '--json', '--pack-destination', dir,
      ], root)));
  if (source) {
    for (const { filename } of packed) {
      assert.match(filename, /^circt-[a-z0-9.-]+\.tgz$/);
      copyFileSync(join(source, filename), join(dir, filename));
    }
  }
  const archives = Object.fromEntries(packed.map((pkg) => [pkg.name, 'file:./' + pkg.filename]));
  const { ['@circt/circt']: sdk, ...overrides } = archives;
  assert.ok(sdk);
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: { '@circt/circt': sdk },
      overrides,
    })
  );
  run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund']);
  const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
  for (const pkg of packed) {
    const path = 'node_modules/' + pkg.name;
    const matches = Object.keys(lock.packages).filter((key) => key === path || key.endsWith('/' + path));
    assert.deepEqual(matches, [path], 'expected a single installed copy of ' + pkg.name);
    const installed = lock.packages[path];
    assert.equal(installed.integrity, pkg.integrity, pkg.name);
    assert.equal(installed.version, pkg.version, pkg.name);
  }

  const readme = readFileSync(join(dir, 'node_modules/@circt/circt/README.md'), 'utf8');
  const core = packed.find((pkg) => pkg.name === '@circt/core');
  assert.ok(core.files.some((file) => file.path === 'native/bridge.c'));
  assert.ok(core.files.some((file) => file.path === 'dsl/index.d.ts'));
  const native = core.files.some((file) => /libcirct_graph_interpreter\.(so|dylib)$/.test(file.path));
  if (source || process.env.CIRCT_REQUIRE_GRAPH === '1') assert.ok(native, 'missing native graph library in archive');
  if (native) {
    // An installed interpreter must work without access to external tools,
    // sibling repositories or the build machine's library search paths.
    for (const path of ['generators.mjs', 'graph.mjs', 'worker.mjs']) {
      copyFileSync(new URL(path, import.meta.url), join(dir, path));
    }
    execFileSync(process.execPath, ['--test', 'graph.mjs'], {
      cwd: dir,
      env: { PATH: dir, HOME: dir },
      stdio: 'inherit',
    });
    const counter = readme.match(/## Try a circuit in Node[\s\S]*?```js\n([\s\S]*?)\n```/)[1];
    // Submit one complete expression so piped input waits for import().
    const output = execFileSync(process.execPath, ['--interactive'], {
      cwd: dir,
      env: { PATH: dir, HOME: dir, NODE_REPL_HISTORY: '' },
      input: 'await (async () => {\n' + counter + '\n})()\n',
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.doesNotMatch(output, /Uncaught/);
    assert.match(output, /\b3n\r?\n/);
  }
  if (!process.argv.includes('--graph-only')) checkCompiler(readme);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

function checkCompiler(readme) {
  const example = readme.match(/```js\n([\s\S]*?)\n```/)[1];
  for (const [operand, expected] of [
    [40, 42n],
    [254, 0n],
  ]) {
    const code = example.replace('40 : i8', operand + ' : i8');
    writeFileSync(join(dir, 'add.mjs'), code + '\nexport { samples };\n');
    const probe = `
      import assert from 'node:assert/strict';
      import { samples } from './add.mjs';
      assert.deepEqual(samples, [{ name: 'sum', value: ${expected}n }]);
    `;
    run(process.execPath, ['--input-type=module', '--eval', probe]);
  }
  copyFileSync(new URL('consumer.mts', import.meta.url), join(dir, 'consumer.mts'));
  run('tsc', [
    '--noEmit',
    '--strict',
    '--target',
    'ES2022',
    '--module',
    'NodeNext',
    '--verbatimModuleSyntax',
    'consumer.mts',
  ]);
  console.log('Verified isolated npm installation, the adder and overflow, and TypeScript declarations.');
}
