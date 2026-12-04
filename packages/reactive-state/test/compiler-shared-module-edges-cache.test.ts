import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { GENERATED } from '../src/compiler/app-route.ts';
import { compileApp } from '../src/compiler/index.ts';
import { Modules } from '../src/compiler/modules.ts';
import { OPERATION_STUB_PROLOGUE } from '../src/compiler/output-paths.ts';
import { TypeSession } from '../src/compiler/type-checker.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';
import { application, removed } from './fixtures/application.ts';

const CHAIN = { count: 12, maxPerEdge: 2 } as const;

describe('per-compile caching of shared module edges and own diagnostics', () => {
  let api: API;
  let tempDir: string;

  beforeAll(() => {
    api = openTypeScript();
    const directory = mkdtempSync(path.join(os.tmpdir(), 'rs-shared-edges-cache-'));
    tempDir = realpathSync(directory);
  });

  afterAll(() => {
    rmSync(tempDir, { force: true, recursive: true });
    api[Symbol.dispose]();
  });

  it('caches shared chain edges across multiple entry wrappers without quadratic resolutions', () => {
    const dir = path.join(tempDir, 'shared-chain');
    const chainDir = path.join(dir, 'chain');
    const wrappersDir = path.join(dir, 'wrappers');
    mkdirSync(chainDir, { recursive: true });
    mkdirSync(wrappersDir, { recursive: true });

    for (let index = 0; index < CHAIN.count; index += 1) {
      const body =
        index === CHAIN.count - 1
          ? `export function step${String(index)}(value: number): number { return value + 1; }\n`
          : `import { step${String(index + 1)} } from './c-${String(index + 1)}.ts';\nexport function step${String(index)}(value: number): number { return step${String(index + 1)}(value) + 1; }\n`;
      writeFileSync(path.join(chainDir, `c-${String(index)}.ts`), body, 'utf8');
    }

    for (let index = 0; index < CHAIN.count; index += 1) {
      writeFileSync(
        path.join(wrappersDir, `w-${String(index)}.ts`),
        `import { step0 } from '../chain/c-0.ts';\nexport function wrap${String(index)}(value: number): number { return step0(value) + ${String(index)}; }\n`,
        'utf8',
      );
    }

    using modules = new Modules(api, dir);
    const resolveSpy = vi.spyOn(modules, 'resolve');

    for (let index = 0; index < CHAIN.count; index += 1) {
      const result = modules.targetOf(
        `./wrappers/w-${String(index)}.ts`,
        path.join(dir, 'entry.ts'),
      );

      expect(result.kind).toBe('shared');
      expect(result.unsettled).toBeUndefined();
    }

    const chainResolves = resolveSpy.mock.calls.filter(([, importer]) =>
      importer.startsWith(chainDir),
    );
    const chainEdges = CHAIN.count - 1;

    expect(chainResolves.length).toBeLessThanOrEqual(chainEdges * CHAIN.maxPerEdge);

    const recordedChainEdges = modules
      .resolutions()
      .filter((resolution) => resolution.importer.startsWith(chainDir));

    expect(recordedChainEdges).toHaveLength(chainEdges);
  });

  it('reuses syntax-only aggregate results across repeated imports', () => {
    const dir = path.join(tempDir, 'repeated-syntax-only-chain');
    mkdirSync(dir, { recursive: true });

    for (let index = 0; index < CHAIN.count; index += 1) {
      const body =
        index === CHAIN.count - 1
          ? `export function step${String(index)}(value: number): number { return value + 1; }\n`
          : `import { step${String(index + 1)} } from './c-${String(index + 1)}.ts';\nexport function step${String(index)}(value: number): number { return step${String(index + 1)}(value) + 1; }\n`;
      writeFileSync(path.join(dir, `c-${String(index)}.ts`), body, 'utf8');
    }

    using modules = new Modules(api, dir);
    const parse = vi.spyOn(modules, 'parse');
    expect(modules.targetOf('./c-0.ts', path.join(dir, 'first.ts')).unsettled).toBeUndefined();
    const parsesAfterFirstImport = parse.mock.calls.length;
    expect(modules.targetOf('./c-0.ts', path.join(dir, 'second.ts')).unsettled).toBeUndefined();
    expect(parse).toHaveBeenCalledTimes(parsesAfterFirstImport);
  });

  it('preserves breadth-first attribution and self-attribution after caching shared nodes', () => {
    const dir = path.join(tempDir, 'bfs-attribution');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'deep-bad.ts'), 'export const a = Math.random();\n', 'utf8');
    writeFileSync(path.join(dir, 'direct-bad.ts'), 'export const b = Math.random();\n', 'utf8');
    writeFileSync(
      path.join(dir, 'branch.ts'),
      "import { a } from './deep-bad.ts';\nexport const x = a;\n",
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'entry.ts'),
      "import { x } from './branch.ts';\nimport { b } from './direct-bad.ts';\nexport const y = x + b;\n",
      'utf8',
    );

    using modules = new Modules(api, dir);

    // Warm the cache on `branch` first so `branch` and `deep-bad` are already analyzed.
    expect(modules.unsettledOf(path.join(dir, 'branch.ts'))).toMatch(
      /^`deep-bad\.ts`, which it imports,/u,
    );
    // BFS from `entry` must still attribute the closer direct import `direct-bad.ts`.
    expect(modules.unsettledOf(path.join(dir, 'entry.ts'))).toMatch(
      /^`direct-bad\.ts`, which it imports,/u,
    );
    // Querying `direct-bad.ts` directly must still use self-attribution (`its code ...`).
    expect(modules.unsettledOf(path.join(dir, 'direct-bad.ts'))).toMatch(/^its code /u);
  });

  it('handles shared cycles and caches their edges across multiple entry points', () => {
    const dir = path.join(tempDir, 'shared-cycles');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'cycle-a.ts'),
      "import { b } from './cycle-b.ts';\nexport const a = (n: number): number => (n > 0 ? b(n - 1) : 0);\n",
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'cycle-b.ts'),
      "import { a } from './cycle-a.ts';\nexport const b = (n: number): number => (n > 0 ? a(n - 1) : 1);\n",
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'unsettled-cycle-a.ts'),
      "import { b } from './unsettled-cycle-b.ts';\nexport const a = (): number => b();\n",
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'unsettled-cycle-b.ts'),
      "import { a } from './unsettled-cycle-a.ts';\nexport const b = (): number => Math.random() + (a ? 0 : 1);\n",
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'wrap-1.ts'),
      "import { a } from './cycle-a.ts';\nexport const w1 = a;\n",
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'wrap-2.ts'),
      "import { a } from './cycle-a.ts';\nexport const w2 = a;\n",
      'utf8',
    );

    using modules = new Modules(api, dir);

    expect(modules.targetOf('./wrap-1.ts', path.join(dir, 'entry.ts'))).toMatchObject({
      kind: 'shared',
      unsettled: undefined,
    });
    expect(modules.targetOf('./wrap-2.ts', path.join(dir, 'entry.ts'))).toMatchObject({
      kind: 'shared',
      unsettled: undefined,
    });
    expect(modules.unsettledOf(path.join(dir, 'unsettled-cycle-a.ts'))).toMatch(
      /^`unsettled-cycle-b\.ts`, which it imports,/u,
    );
    expect(modules.unsettledOf(path.join(dir, 'unsettled-cycle-b.ts'))).toMatch(/^its code /u);
  });

  it('keeps type-only imports erased and inline type specifiers as runtime shared edges', () => {
    const dir = path.join(tempDir, 'type-only-edges');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'unsettled.ts'),
      'export type T = number;\nexport const stamp = Math.random();\n',
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'erased.ts'),
      "import type { T } from './unsettled.ts';\nexport type { T as U } from './unsettled.ts';\nexport const value: T = 1;\n",
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'inline-type.ts'),
      "import { type T } from './unsettled.ts';\nexport const value: T = 1;\n",
      'utf8',
    );

    using modules = new Modules(api, dir);

    expect(modules.unsettledOf(path.join(dir, 'erased.ts'))).toBeUndefined();
    expect(modules.unsettledOf(path.join(dir, 'inline-type.ts'))).toMatch(
      /^`unsettled\.ts`, which it imports,/u,
    );
  });

  it('re-evaluates cached own diagnostic when TypeSession rebuilds for a later wrapper', () => {
    const dir = path.join(tempDir, 'type-session-rebuild');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true } }),
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'global-box.ts'),
      'export {};\ndeclare global { interface GlobalBox { readonly stack: string; } }\n',
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'helper.ts'),
      "export function f(entries: readonly [string, GlobalBox][]) { const m = new Map<string, GlobalBox>(entries); return m.get('a')?.stack; }\n",
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'wrapper1.ts'),
      "import { f } from './helper.ts';\nexport const w1 = f;\n",
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'wrapper2.ts'),
      "import type {} from './global-box.ts';\nimport { f } from './helper.ts';\nexport function w2(entries: readonly [string, GlobalBox][]) { const m = new Map<string, GlobalBox>(entries); return m.get('a')?.stack ?? f(entries); }\n",
      'utf8',
    );

    using modules = new Modules(api, dir);

    expect(modules.targetOf('./wrapper1.ts', path.join(dir, 'entry.ts')).unsettled).toMatch(
      /^`helper\.ts`, which it imports,/u,
    );
    expect(modules.targetOf('./wrapper2.ts', path.join(dir, 'entry.ts')).unsettled).toBeUndefined();
  });

  it('rechecks cached importer after same-config text expansion', () => {
    const dir = path.join(tempDir, 'type-session-added-wrapper');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true } }),
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'global-box.ts'),
      'export {};\ndeclare global { interface GlobalBox { readonly stack: string; } }\n',
      'utf8',
    );
    const helper = path.join(dir, 'helper.ts');
    const wrapper = path.join(dir, 'wrapper.ts');
    const entry = path.join(dir, 'entry.ts');
    writeFileSync(
      helper,
      "export function f(entries: readonly [string, GlobalBox][]) { const m = new Map<string, GlobalBox>(entries); return m.get('a')?.stack; }\n",
      'utf8',
    );
    writeFileSync(
      wrapper,
      "import type {} from './global-box.ts';\nexport { f } from './helper.ts';\n",
      'utf8',
    );
    writeFileSync(entry, "export { f } from './helper.ts';\n", 'utf8');

    const checked = vi.spyOn(TypeSession.prototype, 'checked');
    const queriesFor = (file: string): number =>
      checked.mock.calls.filter(([checkedFile]) => checkedFile === file).length;
    const resultsFor = (file: string): readonly unknown[] =>
      checked.mock.results.flatMap((result, index) =>
        checked.mock.calls[index]?.[0] === file && result.type === 'return' ? [result.value] : [],
      );
    try {
      using modules = new Modules(api, dir);
      const importer = path.join(dir, 'consumer.ts');
      expect(modules.targetOf('./entry.ts', importer).unsettled).toMatch(
        /^`helper\.ts`, which it imports,/u,
      );
      modules.parse(wrapper, false);
      expect(modules.targetOf('./entry.ts', importer).unsettled).toBeUndefined();
      expect(modules.unsettledOf(entry)).toBeUndefined();
      const helperProgram = resultsFor(helper)[0];
      expect(helperProgram).toBeDefined();
      const wrapperReason = modules.unsettledOf(wrapper);
      expect(queriesFor(wrapper)).toBe(0);
      expect(wrapperReason).toBeUndefined();
      expect(resultsFor(helper).some((program) => program !== helperProgram)).toBe(true);
      expect(modules.unsettledOf(helper)).toBeUndefined();
    } finally {
      checked.mockRestore();
    }
  });

  it('invalidates an aggregate after a later same-config program rebuild', () => {
    const dir = path.join(tempDir, 'aggregate-revision-order');
    const helper = path.join(dir, 'helper.ts');
    const later = path.join(dir, 'later.ts');
    const late = path.join(dir, 'late-global.ts');
    const entry = path.join(dir, 'entry.ts');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'global-box.ts'),
      'export {};\ndeclare global { interface GlobalBox { readonly stack: string; } }\n',
      'utf8',
    );
    const typedSource = (name: string): string =>
      `import type {} from './global-box.ts';\nexport function ${name}(entries: readonly [string, GlobalBox][]) { const values = new Map<string, GlobalBox>(entries); return values.get('a')?.stack; }\n`;
    writeFileSync(helper, typedSource('first'), 'utf8');
    writeFileSync(later, typedSource('second'), 'utf8');
    writeFileSync(
      entry,
      "import { first } from './helper.ts';\nimport { second } from './later.ts';\nexport { first, second };\n",
      'utf8',
    );
    writeFileSync(
      late,
      'export {};\ndeclare global { interface LateGlobal { readonly value: string; } }\n',
      'utf8',
    );

    using modules = new Modules(api, dir);
    const originalParse = modules.parse.bind(modules);
    const parse = vi.spyOn(modules, 'parse');
    const checked = vi.spyOn(TypeSession.prototype, 'checked');
    let laterParses = 0;
    let addedLateRoot = false;
    parse.mockImplementation((file, syntax) => {
      const parsed = originalParse(file, syntax);
      laterParses += Number(file === later);
      if (file === later && laterParses === 2) {
        originalParse(late, false);
        addedLateRoot = true;
      }
      return parsed;
    });
    try {
      expect(modules.unsettledOf(entry)).toBeUndefined();
      expect(addedLateRoot).toBe(true);
      expect(checked.mock.calls.some(([file]) => file === helper)).toBe(true);
      expect(checked.mock.calls.some(([file]) => file === later)).toBe(true);
      const parsesAfterFirstQuery = parse.mock.calls.length;
      expect(modules.unsettledOf(entry)).toBeUndefined();
      expect(parse.mock.calls.length).toBeGreaterThan(parsesAfterFirstQuery);
    } finally {
      parse.mockRestore();
      checked.mockRestore();
    }
  });

  it('does not rebuild a shared checker for each sequential component root', async () => {
    const component = (ambient: boolean, name: string): string =>
      `${ambient ? "import type {} from '@/components/global-box.ts';\n" : ''}import { f } from '@/components/checker-helper.ts';\nexport default function ${name}() { return <div>{f([])}</div>; }\n`;
    const app = await application({
      'components/checker-helper.ts':
        "export function f(entries: readonly [string, GlobalBox][]) { const values = new Map<string, GlobalBox>(entries); return values.get('a')?.stack; }\n",
      'components/global-box.ts':
        'export {};\ndeclare global { interface GlobalBox { readonly stack: string; } }\n',
      'components/zz-rebuild-one.reactive.tsx': component(false, 'RebuildOne'),
      'components/zz-rebuild-two.reactive.tsx': component(true, 'RebuildTwo'),
    });
    const checked = vi.spyOn(TypeSession.prototype, 'checked');
    const helper = path.join(app.src, 'components/checker-helper.ts');
    try {
      compileApp({ api, appDir: app.appDir, outDir: app.out, srcDir: app.src });
      const programs = checked.mock.results.flatMap((result, index) =>
        checked.mock.calls[index]?.[0] === helper && result.type === 'return' ? [result.value] : [],
      );
      expect(new Set(programs).size).toBe(1);
    } finally {
      checked.mockRestore();
      await removed(app);
    }
  });

  it('skips revisions for syntax-only diagnostics', () => {
    const dir = path.join(tempDir, 'syntax-only-revision');
    const file = path.join(dir, 'plain.ts');
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, 'export const value = 1;\n', 'utf8');

    const revision = vi.spyOn(TypeSession.prototype, 'revision');
    try {
      using modules = new Modules(api, dir);
      expect(modules.unsettledOf(file)).toBeUndefined();
      expect(revision).not.toHaveBeenCalled();
    } finally {
      revision.mockRestore();
    }
  });

  it('keeps type diagnostics cached when a different configuration rebuilds its program', () => {
    const dir = path.join(tempDir, 'type-session-separate-programs');
    const firstConfig = path.join(dir, 'first');
    const secondConfig = path.join(dir, 'second');
    const helper = path.join(firstConfig, 'helper.ts');
    const wrappers = ['wrapper-one.ts', 'wrapper-two.ts'].map((name) =>
      path.join(secondConfig, name),
    );
    mkdirSync(firstConfig, { recursive: true });
    mkdirSync(secondConfig, { recursive: true });
    const config = JSON.stringify({ compilerOptions: { strict: true } });
    writeFileSync(path.join(firstConfig, 'tsconfig.json'), config, 'utf8');
    writeFileSync(path.join(secondConfig, 'tsconfig.json'), config, 'utf8');
    const globalBox =
      'export {};\ndeclare global { interface GlobalBox { readonly stack: string; } }\n';
    writeFileSync(path.join(firstConfig, 'global-box.ts'), globalBox, 'utf8');
    writeFileSync(path.join(secondConfig, 'global-box.ts'), globalBox, 'utf8');
    writeFileSync(
      helper,
      "import type {} from './global-box.ts';\nexport function f(entries: readonly [string, GlobalBox][]) { const m = new Map<string, GlobalBox>(entries); return m.get('a')?.stack; }\n",
      'utf8',
    );
    for (const wrapper of wrappers) {
      writeFileSync(
        wrapper,
        "import type {} from './global-box.ts';\nimport { f } from '../first/helper.ts';\nexport function wrap(entries: readonly [string, GlobalBox][]) { const m = new Map<string, GlobalBox>(entries); return m.get('a')?.stack ?? f(entries); }\n",
        'utf8',
      );
    }

    const checked = vi.spyOn(TypeSession.prototype, 'checked');
    const queriesFor = (file: string): number =>
      checked.mock.calls.filter(([checkedFile]) => checkedFile === file).length;
    const resultsFor = (file: string): readonly unknown[] =>
      checked.mock.results.flatMap((result, index) =>
        checked.mock.calls[index]?.[0] === file && result.type === 'return' ? [result.value] : [],
      );

    try {
      using modules = new Modules(api, dir);
      modules.unsettledOf(helper);
      const helperQueries = queriesFor(helper);
      expect(helperQueries).toBeGreaterThan(0);
      const helperProgram = resultsFor(helper)[0];
      expect(helperProgram).toBeDefined();
      const wrapperPrograms: unknown[] = [];

      for (const wrapper of wrappers) {
        expect(modules.unsettledOf(wrapper)).toBeUndefined();
        expect(queriesFor(wrapper)).toBeGreaterThan(0);
        const wrapperProgram = resultsFor(wrapper)[0];
        expect(wrapperProgram).not.toBe(helperProgram);
        wrapperPrograms.push(wrapperProgram);
        expect(resultsFor(helper).every((program) => program === helperProgram)).toBe(true);
      }
      expect(new Set(wrapperPrograms).size).toBe(wrappers.length);
      expect(queriesFor(helper)).toBe(helperQueries);
    } finally {
      checked.mockRestore();
    }
  });

  it('reuses cached resolution results on repeated resolve calls without re-hitting the filesystem', () => {
    const dir = path.join(tempDir, 'resolve-fs-cache');
    mkdirSync(dir, { recursive: true });
    const entry = path.join(dir, 'entry.ts');
    const target = path.join(dir, 'target.ts');
    const missing = path.join(dir, 'missing.ts');
    writeFileSync(target, 'export const value = 1;\n', 'utf8');

    using modules = new Modules(api, dir);

    const firstResolved = modules.resolve('./target.ts', entry);
    const firstMissing = modules.resolve('./missing.ts', entry);

    rmSync(target, { force: true });
    writeFileSync(missing, 'export const value = 2;\n', 'utf8');

    expect(firstResolved).toBeDefined();
    expect(firstMissing).toBeUndefined();
    expect(modules.resolve('./target.ts', entry)).toBe(firstResolved);
    expect(modules.resolve('./missing.ts', entry)).toBeUndefined();
    expect(modules.resolutions()).toHaveLength(2);
  });

  it('keeps generated operation stubs filtered on resolution-cache hits', () => {
    const dir = path.join(tempDir, 'resolve-generated-output-cache');
    const srcDir = path.join(dir, 'src');
    const importer = path.join(srcDir, 'app', 'page.ts');
    const outDir = path.join(dir, '.reactive');
    const stub = path.join(outDir, 'actions', 'audit.operations.ts');
    const specifier = '../../.reactive/actions/audit.operations.ts';
    mkdirSync(path.dirname(importer), { recursive: true });
    mkdirSync(path.dirname(stub), { recursive: true });
    writeFileSync(importer, `import { auditProject } from '${specifier}';\n`, 'utf8');
    writeFileSync(
      stub,
      `${GENERATED} from actions/audit.operations.ts.\n${OPERATION_STUB_PROLOGUE}\n`,
      'utf8',
    );

    using modules = new Modules(api, srcDir, outDir);

    expect(modules.resolve(specifier, importer)).toBeUndefined();
    expect(modules.resolve(specifier, importer)).toBeUndefined();
    expect(modules.resolutions()).toStrictEqual([{ importer, specifier, file: stub }]);
  });
});
