import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Only assemble a public SDK from the four native builds. Developers can
// still use npm pack --workspaces to test a single-platform source tree.
const root = fileURLToPath(new URL('../', import.meta.url));
const destination = resolve(process.argv[2] ?? 'dist');
const platforms = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64'];
const binaries = platforms.flatMap((platform) => {
  const prefix = 'native/prebuilds/' + platform + '/';
  const suffix = platform.startsWith('darwin') ? 'dylib' : 'so';
  return [prefix + 'bridge.node', prefix + 'libcirct_graph_interpreter.' + suffix];
});
mkdirSync(destination, { recursive: true });
assert.deepEqual(readdirSync(destination), [], 'Choose an empty output directory');
const packed = Object.values(JSON.parse(execFileSync('npm', [
  'pack', '--workspaces', '--offline', '--ignore-scripts', '--json', '--pack-destination', destination,
], { cwd: root, encoding: 'utf8' })));
assert.deepEqual(packed.map((p) => p.name).sort(), ['@circt/circt', '@circt/core', '@circt/sim']);
const core = packed.find((p) => p.name === '@circt/core');
assert.ok(packed.every((p) => p.version === core.version), 'SDK versions disagree');
assert.deepEqual(
  core.files.filter((f) => f.path.startsWith('native/prebuilds/')).map((f) => f.path).sort(),
  binaries.sort(),
  'Release packages need the Node-API bridge and graph library for every target'
);
writeFileSync(join(destination, 'packages.json'), JSON.stringify(packed, null, 2) + '\n');
for (const pkg of packed) console.log(pkg.filename, pkg.integrity);
