import { fileURLToPath } from 'node:url';

let directory;
export function prebuilds() {
  if (!directory) {
    const platform =
      process.platform === 'linux' && !process.report?.getReport().header.glibcVersionRuntime
        ? 'linux-musl'
        : process.platform;
    directory = fileURLToPath(new URL('./prebuilds/' + platform + '-' + process.arch + '/', import.meta.url));
  }
  return directory;
}
export const extension = process.platform === 'darwin' ? 'dylib' : 'so';
export const interpreter = 'libcirct_graph_interpreter.' + extension;
