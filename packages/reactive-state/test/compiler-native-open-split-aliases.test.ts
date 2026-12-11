import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { nativeOpen } from '../src/compiler/write-handed-native-open.ts';

/** How many times aliases, or text, split and join again: following each path takes seconds. */
const DEPTH = 18;

/** How long, in milliseconds, one scan may take where each alias, or text, is followed once. */
const LIMIT = 1000;

/** How many times text doubles: past it, the text is longer than the language lets text be. */
const WIDE = 30;

/** The modules specifiers name, by the specifier: the one module in sight imports none of them. */
const TARGETS: ReadonlyMap<string, string> = new Map([['@/elsewhere', 'elsewhere.ts']]);

/**
 * A module whose member read by a key the compile cannot read flows through aliases that split and
 * join again `depth` times — `const a = p; const b = p; const q = flag ? a : b;` — and ends in a
 * test of its type, which changes nothing.
 */
function splitAliases(depth: number): string {
  const lines = [
    "const key = ['__', 'proto__'].join('');",
    'const p0 = (new Map() as unknown as Record<string, unknown>)[key];',
    'export function pick(flag: boolean): string {',
  ];
  for (let level = 1; level <= depth; level += 1) {
    const at = String(level);
    const before = `p${String(level - 1)}`;
    lines.push(
      `  const a${at} = ${before}; const b${at} = ${before};`,
      `  const p${at} = flag ? a${at} : b${at};`,
    );
  }
  lines.push(`  return typeof p${String(depth)};`, '}');
  return lines.join('\n');
}

/**
 * A module whose text `const`s each join the one before with itself `depth` times, from `first` —
 * `const s1 = s0 + s0;` — text that names no prototype.
 */
function joinedTexts(depth: number, first = ''): string {
  const lines = [`const s0 = '${first}';`];
  for (let level = 1; level <= depth; level += 1) {
    const before = `s${String(level - 1)}`;
    lines.push(`const s${String(level)} = ${before} + ${before};`);
  }
  return lines.join('\n');
}

/** How `nativeOpen('Map')` answers of the one module `source` as `file`, and how long it took. */
function timedScan(file: string, source: string): { readonly open: boolean; readonly ms: number } {
  using api = openTypeScript();
  using parsed = parseModule(api, file, source);
  const reading = {
    parse: () => parsed.sourceFile,
    targetOf: (specifier: string) => TARGETS.get(specifier),
    commits: () => false,
  };
  const started = performance.now();
  const open = nativeOpen('Map', { reading, files: [file] });
  return { open, ms: performance.now() - started };
}

describe('whether code may change what a constructor of the language’s gives its instances', () => {
  it.each([
    ['const tags = new Map(); export function setTag(key, value) { tags[key] = value; }', true],
    ['const tags = new Map(); export function readTag(key) { return typeof tags[key]; }', false],
    ['const tags = new Map(); tags.label = "labels";', false],
    ['const tags = {}; export function setTag(key, value) { tags[key] = value; }', false],
  ] as const)('reads the effect of %s', (source, expected) => {
    expect(timedScan('map-fields.ts', source).open).toBe(expected);
  });

  it('follows each alias of a member read once, where aliases split and join again', () => {
    const { open, ms } = timedScan('split-aliases.ts', splitAliases(DEPTH));

    expect(open).toBe(false);
    expect(ms).toBeLessThan(LIMIT);
  });

  it('reads the text of each `const` once, where text joins one with itself', () => {
    const { open, ms } = timedScan('joined-texts.ts', joinedTexts(DEPTH));

    expect(open).toBe(false);
    expect(ms).toBeLessThan(LIMIT);
  });

  it('reads no text longer than a prototype key, where text doubles past the longest text', () => {
    const { open, ms } = timedScan('doubled-texts.ts', joinedTexts(WIDE, 'x'));

    expect(open).toBe(false);
    expect(ms).toBeLessThan(LIMIT);
  });
});
