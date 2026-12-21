import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** A streamed decode keeps bytes and a seen BOM in its decoder; a whole decode starts and ends clean. */
const LEAD = 'new Uint8Array([0xc2])';
/** Startup code that leaves the lead byte of a sequence in the decoder. */
const PRIME = `box.decoder.decode(${LEAD}, { stream: true });`;
/** A key the compile cannot read, which is `decode` as the code runs. */
const KEY = "const key = ['de', 'code'].join('') as 'decode';";
/** What the layout reads where only a recorded write, not its own decode, may make it private. */
const ENCODING = 'box.decoder.encoding';

/**
 * Known precision gap: an object made to inherit `TextDecoder.prototype` (`Object.setPrototypeOf`)
 * hands a native prototype on, which the lending scan fails closed on: the route is private with
 * the `Object.prototype` reason, not the proof of the write.
 */
const COARSE: ReadonlySet<string> = new Set([
  'a decode an object made to inherit the prototype answers primes at startup',
]);

const CASES = [
  {
    name: 'peer subclass decoder streams into retained holder',
    setup: 'class Decoder extends TextDecoder {}',
    decoder: 'new Decoder()',
    called: `box.decoder.decode(${LEAD}, { stream: true })`,
    changed: true,
  },
  {
    name: 'peer inherited decoder streams into retained holder',
    setup: 'class Base extends TextDecoder {} class Decoder extends Base {}',
    decoder: 'new Decoder()',
    called: `box.decoder.decode(${LEAD}, { stream: true })`,
    changed: true,
  },
  {
    name: 'peer named decoder subclass whole decode stays conservative',
    setup: 'class Decoder extends TextDecoder {}',
    decoder: 'new Decoder()',
    called: `box.decoder.decode(${LEAD})`,
    changed: false,
    shared: false,
  },
  {
    name: 'peer overridden decoder method stays conservative',
    setup:
      "class Decoder extends TextDecoder {override decode(_bytes?:BufferSource,_options?:TextDecodeOptions){return 'fixed'}}",
    decoder: 'new Decoder()',
    called: `box.decoder.decode(${LEAD}, { stream: true })`,
    changed: false,
    shared: false,
  },
  {
    name: 'a streamed decode keeps bytes in the imported decoder',
    called: `box.decoder.decode(${LEAD}, { stream: true })`,
    changed: true,
  },
  {
    name: 'a bracket streamed decode keeps bytes in the decoder',
    called: `box.decoder['decode'](${LEAD}, { stream: true })`,
    changed: true,
  },
  {
    name: 'a computed stream option may keep decoder bytes',
    called: `const bytes = ${LEAD}; box.decoder.decode(bytes, { stream: bytes.length > 0 })`,
    changed: true,
  },
  {
    name: 'options held by a constant may stream',
    called: `const options = { stream: true }; box.decoder.decode(${LEAD}, options)`,
    changed: true,
  },
  {
    name: 'a spread argument tuple streams into the decoder',
    called: `const given = [${LEAD}, { stream: true }] as const; box.decoder.decode(...given)`,
    changed: true,
  },
  {
    name: 'an inherited stream option keeps bytes in the decoder',
    called: `box.decoder.decode(${LEAD}, { __proto__: { stream: true } } as unknown as TextDecodeOptions)`,
    changed: true,
  },
  {
    name: 'a quoted prototype entry passes its stream option',
    called: `box.decoder.decode(${LEAD}, { '__proto__': { stream: true } } as unknown as TextDecodeOptions)`,
    changed: true,
  },
  {
    name: 'a stream option two prototypes up is inherited',
    called: `box.decoder.decode(${LEAD}, { __proto__: { __proto__: { stream: true } } } as unknown as TextDecodeOptions)`,
    changed: true,
  },
  {
    name: 'an inherited stream option of a named literal may stream',
    called: `const streaming = { stream: true }; box.decoder.decode(${LEAD}, { __proto__: streaming } as unknown as TextDecodeOptions)`,
    changed: true,
  },
  {
    name: 'an inherited stream option primes at startup',
    writerPrime: `box.decoder.decode(${LEAD}, { __proto__: { stream: true } } as unknown as TextDecodeOptions);`,
    called: 'box.decoder.decode()',
    changed: true,
  },
  {
    name: 'a borrowed streamed decode keeps bytes in the decoder',
    called: `TextDecoder.prototype.decode.call(box.decoder, ${LEAD}, { stream: true })`,
    changed: true,
  },
  {
    name: 'an applied streamed decode keeps bytes in the decoder',
    called: `TextDecoder.prototype.decode.apply(box.decoder, [${LEAD}, { stream: true }])`,
    changed: true,
  },
  {
    name: 'a Reflect applied streamed decode keeps decoder bytes',
    called: `Reflect.apply(TextDecoder.prototype.decode, box.decoder, [${LEAD}, { stream: true }])`,
    changed: true,
  },
  {
    name: 'an invoked bound streamed decode keeps decoder bytes',
    called: `const decode = TextDecoder.prototype.decode.bind(box.decoder); decode(${LEAD}, { stream: true })`,
    changed: true,
  },
  {
    name: 'an applied list of a name may stream',
    called: `const given: [Uint8Array, { stream: boolean }] = [${LEAD}, { stream: true }]; TextDecoder.prototype.decode.apply(box.decoder, given)`,
    changed: true,
  },
  {
    // Native code leaves this decoder clean; a borrowed receiver is never shown never streamed into.
    name: 'a borrowed whole decode stays a conservative write',
    called: `TextDecoder.prototype.decode.call(box.decoder, ${LEAD})`,
    changed: false,
    shared: false,
  },
  {
    // As above: a whole decode flushes what a stream may have left in a receiver not shown pristine.
    name: 'a borrowed stream false decode stays a conservative write',
    called: `TextDecoder.prototype.decode.call(box.decoder, ${LEAD}, { stream: false })`,
    changed: false,
    shared: false,
  },
  {
    // Bound, `decode` may be called anywhere: no decoder is shown never streamed into, so the
    // layout's own whole decode is taken to flush one.
    name: 'an uninvoked bound decode stays a conservative write',
    called: 'const decode = TextDecoder.prototype.decode.bind(box.decoder); void decode',
    changed: false,
    shared: false,
  },
  {
    name: 'a whole decode flushes a decoder primed at startup',
    prime: PRIME,
    called: 'box.decoder.decode()',
    changed: true,
  },
  {
    name: 'a decode of no options flushes a primed decoder',
    prime: PRIME,
    called: 'box.decoder.decode(new Uint8Array([0x41]))',
    changed: true,
  },
  {
    name: 'a stream false decode flushes a primed decoder',
    prime: PRIME,
    called: 'box.decoder.decode(new Uint8Array([0x41]), { stream: false })',
    changed: true,
  },
  {
    name: 'a borrowed whole decode flushes a primed decoder',
    prime: PRIME,
    called: 'TextDecoder.prototype.decode.call(box.decoder)',
    changed: true,
  },
  {
    name: 'an invoked bound flush of a primed decoder',
    prime: PRIME,
    called: 'const flush = TextDecoder.prototype.decode.bind(box.decoder); flush()',
    changed: true,
  },
  {
    name: 'a decoder the writer primes at startup is flushed',
    writerPrime: PRIME,
    called: 'box.decoder.decode()',
    changed: true,
  },
  {
    name: 'a decode taken apart and borrowed at startup is flushed',
    writerPrime: `const { decode } = TextDecoder.prototype; decode.call(box.decoder, ${LEAD}, { stream: true });`,
    called: 'box.decoder.decode()',
    changed: true,
  },
  {
    name: 'a decode read by its name as text at startup is flushed',
    writerPrime: `Reflect.apply(Reflect.get(TextDecoder.prototype, 'decode'), box.decoder, [${LEAD}, { stream: true }]);`,
    called: 'box.decoder.decode()',
    changed: true,
  },
  {
    name: 'a decode of a computed key at startup is flushed',
    writerPrime: `const method = ['de', 'code'].join('') as 'decode'; box.decoder[method](${LEAD}, { stream: true });`,
    called: 'box.decoder.decode()',
    changed: true,
  },
  {
    name: 'a decoder code made of text primes at startup is flushed',
    writerPrime: `eval('box.decoder.decode(${LEAD}, { stream: true })');`,
    called: 'box.decoder.decode()',
    changed: true,
  },
  {
    name: 'a decode the prototype answers of an unread key writes the receiver it is lent',
    called: `${KEY} TextDecoder.prototype[key].call(box.decoder, ${LEAD}, { stream: true })`,
    shown: ENCODING,
    changed: true,
  },
  {
    name: 'a decoder member read by an unread key writes the decoder',
    called: `${KEY} box.decoder[key](${LEAD}, { stream: true })`,
    shown: ENCODING,
    changed: true,
  },
  {
    name: 'a decode Reflect.get answers of an unread key writes the receiver it is lent',
    called: `${KEY} Reflect.apply(Reflect.get(TextDecoder.prototype, key), box.decoder, [${LEAD}, { stream: true }])`,
    shown: ENCODING,
    changed: true,
  },
  {
    name: 'Reflect.get of a decoder by an unread key writes the decoder',
    called: `${KEY} Reflect.get(box.decoder, key).call(box.decoder, ${LEAD}, { stream: true })`,
    shown: ENCODING,
    changed: true,
  },
  {
    name: 'unread keys of what holds a decoder write the holder',
    called: `const at = ['de', 'coder'].join('') as 'decoder'; ${KEY} box[at][key](${LEAD}, { stream: true })`,
    shown: ENCODING,
    changed: true,
  },
  {
    name: 'a decode an unread key reads, held and bound, writes its receiver',
    called: `${KEY} const read = TextDecoder.prototype[key]; const bound = read.bind(box.decoder); bound(${LEAD}, { stream: true })`,
    shown: ENCODING,
    changed: true,
  },
  {
    name: 'a decode read by its name and lent writes the decoder',
    called: `box.decoder.decode.call(box.decoder, ${LEAD}, { stream: true })`,
    shown: ENCODING,
    changed: true,
  },
  {
    name: 'a held native decode lent writes its receiver',
    called: `const read = TextDecoder.prototype.decode; read.call(box.decoder, ${LEAD}, { stream: true })`,
    shown: ENCODING,
    changed: true,
  },
  {
    // A value of a module that hands a decoder on may hold it: the encoder's unread member too.
    name: 'an unread member of another value the module holds stays a conservative write',
    called: "const field = ['en', 'code'].join('') as 'encode'; void box.encoder[field]",
    shown: ENCODING,
    changed: false,
    shared: false,
  },
  {
    name: 'a decode the prototype answers of an unread key primes at startup',
    writerPrime: `${KEY} TextDecoder.prototype[key].call(box.decoder, ${LEAD}, { stream: true });`,
    called: 'box.decoder.decode()',
    changed: true,
  },
  {
    name: 'a decode Reflect.get answers of an unread key primes at startup',
    writerPrime: `${KEY} Reflect.apply(Reflect.get(TextDecoder.prototype, key), box.decoder, [${LEAD}, { stream: true }]);`,
    called: 'box.decoder.decode()',
    changed: true,
  },
  {
    name: 'a decode taken apart by an unread key primes at startup',
    writerPrime: `${KEY} const { [key]: read } = TextDecoder.prototype; read.call(box.decoder, ${LEAD}, { stream: true });`,
    called: 'box.decoder.decode()',
    changed: true,
  },
  {
    // What a call answers may inherit `decode`, so its unread key leaves no decoder proven pristine.
    name: 'an unread key of what a call answers stays a conservative flush',
    called: `const field = ['a'].join(''); const table = JSON.parse('{"a":1}') as Record<string, number>; void table[field]; box.decoder.decode(${LEAD})`,
    changed: false,
    shared: false,
  },
] as const;

describe('native TextDecoder streaming retains its receiver state', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const setup = 'setup' in row ? `${row.setup} ` : '';
    const decoder = 'decoder' in row ? row.decoder : 'new TextDecoder()';
    const prime = 'prime' in row ? ` ${row.prime}` : '';
    const writerPrime = 'writerPrime' in row ? row.writerPrime : '';
    const holder = `${setup}export function box() {} box.decoder = ${decoder}; box.encoder = new TextEncoder();${prime}`;
    const read = 'box.decoder.decode(new Uint8Array([0xa2]))';
    const shown = 'shown' in row ? row.shown : read;
    const app = await application({
      'viewer-box.ts': holder,
      'viewer-store.ts': [
        "'use server';",
        "import { box } from '@/viewer-box';",
        writerPrime,
        `export async function rememberViewer(): Promise<void> { ${row.called}; }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export async function GET() { await rememberViewer(); return new Response(); }',
      ].join('\n'),
      // The fixture's measurement route holds the global object, through which code may stream into
      // any decoder (`pristineProgram`): in its place, a quiet route keeps the program's decoders
      // shown never streamed into, so each row reads only what its own code does.
      'app/api/fixture/shared-child-counts/route.ts':
        'export function GET(): Response { return new Response(null, { status: 404 }); }',
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-decoded={READ}>{children}</section>;'.replace('READ', () => shown),
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = ['viewer-box.ts', 'viewer-store.ts', 'app/api/remember/route.ts'].map((file) =>
      path.join(app.src, file),
    );
    const layout = path.join(app.src, 'app/boards/layout.tsx');
    using api = openTypeScript(app.root);
    using program = api.createProgram([...files, layout], {
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = files.flatMap((file) => {
      const syntactic = program.getSyntacticDiagnostics(file);
      return [...syntactic, ...program.getSemanticDiagnostics(file)];
    });
    diagnostics.push(...program.getSyntacticDiagnostics(layout));

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    // The modules start twice: once for what a decode reads untouched, once before the call.
    const made = `function made() { ${holder.replace('export ', '')} ${writerPrime} return box; }`;
    const nativeSource = `${made} const expected = made().decoder.decode(new Uint8Array([0xa2])); const box = made(); async function run() { ${row.called}; } await run(); console.log(JSON.stringify({ changed: ${read} !== expected }));`;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);
    expect(JSON.parse(native.stdout.trim())).toStrictEqual({ changed: row.changed });

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    const shared = 'shared' in row ? row.shared : !row.changed;

    expect(board?.shared).toBe(shared);

    const reason = COARSE.has(row.name)
      ? /reads `Object\.prototype`/u
      : /writes between calls|a member of which code may change/u;

    expect(reason.test(board?.private ?? '')).toBe(!shared);
  });
});
