import assert from 'node:assert/strict';
import test from 'node:test';
import { encode, decode, encodeCompatible, decodeCompatible } from '../native/json.js';

for (const [engine, read, write] of [
  ['native', decode, encode],
  ['Node 20', decodeCompatible, encodeCompatible],
]) {
  test(engine + ' preserves wide source literals, escaped quotes and ordinary strings', () => {
    const data = {
      large: 1n << 137n,
      negative: -(1n << 120n),
      frac: 1.25,
      input: ['999999999999999999999', '~4', '~~', '"~circt~8"', '~circt~12', 'x\\"~circt~54'],
      '~circt~511': { ['__proto__']: false, '~44': null },
    };
    const json = write(data);
    assert.ok(json.includes('"large":' + data.large));
    assert.deepEqual(read(json), data);
    assert.deepEqual(read('{"\\u007e12"' + ' '.repeat(80) + ': ["\\u007e34", 9007199254740993]}'), {
      '~12': ['~34', 9007199254740993n],
    });
  });
}
