import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prebuilds, interpreter } from './platform.js';

const root = dirname(fileURLToPath(import.meta.url));
const headers = [
  process.env.NODE_INCLUDE_DIR,
  resolve(dirname(process.execPath), '../include/node'),
  '/usr/include/node',
  '/usr/local/include/node',
].find((dir) => dir && existsSync(join(dir, 'node_api.h')));
if (!headers) throw new Error('Set NODE_INCLUDE_DIR to the directory containing node_api.h');
if (!['darwin', 'linux'].includes(process.platform))
  throw new Error('The native bridge supports macOS and Linux');
mkdirSync(prebuilds(), { recursive: true });
const lib = join(prebuilds(), 'bridge.node');
const tmp = lib + '.' + process.pid;
const linking =
  process.platform === 'darwin' ? ['-bundle', '-undefined', 'dynamic_lookup'] : ['-shared', '-ldl'];
try {
  execFileSync(
    process.env.CC || 'cc',
    [
      '-std=c11',
      '-Wall',
      '-Wextra',
      '-Werror',
      '-O2',
      '-fPIC',
      '-I',
      headers,
      join(root, 'bridge.c'),
      ...linking,
      '-o',
      tmp,
    ],
    { stdio: 'inherit' }
  );
  renameSync(tmp, lib);
} finally {
  rmSync(tmp, { force: true });
}

if (process.argv.includes('--graph')) {
  let source = process.env.CIRCT_GRAPH_LIBRARY;
  if (!source) {
    const runtime = resolve(process.env.CIRCT_RUNTIME_DIR || join(root, '../../../circt-runtime'));
    if (!existsSync(join(runtime, 'crates/circt-graph-interpreter/Cargo.toml'))) {
      throw new Error('Set CIRCT_RUNTIME_DIR to the circt-runtime checkout or supply CIRCT_GRAPH_LIBRARY');
    }
    const build = execFileSync(
      process.env.CARGO || 'cargo',
      [
        'build',
        '--locked',
        '--release',
        '--lib',
        '-p',
        'circt-graph-interpreter',
        '--message-format=json-render-diagnostics',
      ],
      { cwd: runtime, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 16 * 1024 * 1024 }
    );
    const artifacts = build
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    source = artifacts.flatMap((item) => item.filenames ?? []).find((file) => file.endsWith('/' + interpreter));
    if (!source) throw new Error('Cargo did not produce ' + interpreter);
  }
  const destination = join(prebuilds(), interpreter);
  const staged = destination + '.' + process.pid;
  try {
    copyFileSync(source, staged);
    renameSync(staged, destination);
  } finally {
    rmSync(staged, { force: true });
  }
}
