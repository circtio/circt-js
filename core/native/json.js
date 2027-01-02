// The source importer returns integers wider than 53 bits. Graph literals
// already use decimal text, but raw host requests must retain JSON numbers.
const hasSource = JSON.parse('1', (_, value, context) => context?.source === '1');
export function decode(text) {
  if (!/\d{16}/.test(text)) return JSON.parse(text);
  if (hasSource)
    return JSON.parse(text, (_, value, context) => {
      if (typeof value === 'number' && !Number.isSafeInteger(value) && /^-?\d+$/.test(context.source)) {
        return BigInt(context.source);
      }
      return value;
    });

  return decodeCompatible(text);
}

// Node 20 has no reviver context. Keep complete string tokens together,
// including escaped quotes. Escape original marker prefixes on values.
export function decodeCompatible(text) {
  const token = /"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?/g;
  const converted = text.replace(token, (word, offset) => {
    if (word[0] === '"') {
      if (word[1] !== '~' && word[1] !== '\\') return word;
      const s = JSON.parse(word);
      if (!s.startsWith('~') || /^\s*:/.test(text.slice(offset + word.length))) return word;
      return JSON.stringify('~' + s);
    }
    return !Number.isSafeInteger(Number(word)) && /^-?\d+$/.test(word) ? '"~' + word + '"' : word;
  });
  return JSON.parse(converted, (_, v) => {
    if (typeof v !== 'string' || !v.startsWith('~')) return v;
    return v[1] === '~' ? v.slice(1) : BigInt(v.slice(1));
  });
}

export function encode(data) {
  if (JSON.rawJSON)
    return JSON.stringify(data, (_, v) => (typeof v === 'bigint' ? JSON.rawJSON(String(v)) : v));
  return encodeCompatible(data);
}

export function encodeCompatible(data) {
  // On older runtimes use markers only at value positions, never in keys.
  const marker = '~circt~';
  const text = JSON.stringify(data, (_, v) => {
    if (typeof v === 'bigint') return marker + v;
    return typeof v === 'string' && v.startsWith(marker) ? marker + v : v;
  });
  return text.replace(/"(?:[^"\\]|\\.)*"/g, (s, offset) => {
    if (text[offset + s.length] === ':' || !s.startsWith('"' + marker)) return s;
    const value = s.slice(1 + marker.length, -1);
    return value.startsWith(marker) ? '"' + value + '"' : value;
  });
}
