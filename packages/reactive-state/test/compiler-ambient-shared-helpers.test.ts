import { describe, expect, it } from 'vitest';

import { application, positionOf, refusalOf } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * A shared helper that loads a module of Node through `process` is refused where a site reads it,
 * as the authority evaluates it; an ambient declaration of the name beside it — `declare namespace
 * process { … }`, `declare const process: unknown`, any `declare` of it — emits nothing, so the
 * name stays the global's, and the helper is refused as it is without one. A name a namespace of a
 * value, a function or a constant of the module gives is the module's, and its helper is taken.
 */

const FILE = 'components/kinds.reactive.tsx';

/** A component of a state started from a prop, whose site reads what its helper answers. */
const KINDS = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import TodoCommands from '@/components/todo-commands.reactive';",
  "import { loaded } from '@/domain/helpers';",
  '',
  'export default function Kinds({ projectId, first }: { projectId: string; first: string }) {',
  '  const [selected, setSelected] = useReactiveState(first);',
  '  return (',
  '    <section>',
  '      <button type="button" onClick={() => setSelected(\'t2\')}>t2</button>',
  '      <TodoCommands projectId={projectId} id={loaded(selected)} />',
  '    </section>',
  '  );',
  '}',
  '',
].join('\n');

const LOADS = [
  'export function loaded(source: string): string {',
  '  return String(process.getBuiltinModule(source));',
  '}',
];

const UNRELATED = ['function unrelated(process: unknown) {', '  return process;', '}'];

const REFUSED = [
  {
    id: 'namespace',
    lines: ['declare namespace process { const own: number; }', ...LOADS, ...UNRELATED],
    what: 'an ambient namespace of a constant',
  },
  {
    id: 'module-keyword',
    lines: ['declare module process { const own: number; }', ...LOADS, ...UNRELATED],
    what: 'an ambient module of the name',
  },
  {
    id: 'constant',
    lines: ['declare const process: unknown;', ...LOADS],
    what: 'an ambient constant',
  },
  {
    id: 'var',
    lines: ['declare var process: unknown;', ...LOADS],
    what: 'an ambient `var`',
  },
  {
    id: 'function',
    lines: ['declare function process(): void;', ...LOADS],
    what: 'an ambient function',
  },
  {
    id: 'namespace-of-ambient-function',
    lines: [
      'declare function process(): void;',
      'declare namespace process { const own: number; }',
      ...LOADS,
    ],
    what: 'an ambient namespace merged with an ambient function',
  },
] as const;

const TAKEN = [
  {
    id: 'value-namespace',
    lines: [
      'namespace process { export const getBuiltinModule = (name: string) => name; }',
      ...LOADS,
      ...UNRELATED,
    ],
    what: 'a namespace of a value',
  },
  {
    id: 'constant',
    lines: ['const process = { getBuiltinModule: (name: string) => name };', ...LOADS],
    what: 'a constant',
  },
  {
    id: 'function-over-ambient-namespace',
    lines: [
      'function process() {}',
      'declare namespace process { const own: number; }',
      'export function loaded(source: string): string {',
      '  return String(process()) + source;',
      '}',
    ],
    what: 'an ambient namespace merged with a function',
  },
] as const;

describe('a shared helper beside an ambient declaration of a global it reads', () => {
  const { apps, compile } = compilerApplications();

  /** The application whose component reads `loaded` of a helper module written as `lines`. */
  async function appOf(lines: readonly string[]) {
    const app = await application({
      'domain/helpers.ts': `${lines.join('\n')}\n`,
      [FILE]: KINDS,
    });
    apps.push(app);
    return app;
  }

  it.each(REFUSED)('refuses the helper past $id: $what', async ({ lines }) => {
    const app = await appOf(lines);

    expect(refusalOf(compile(app))).toMatchObject({
      ...positionOf(KINDS, 'loaded(selected)'),
      fileName: FILE,
      name: 'ReactiveCompileError',
      reason: expect.stringContaining(
        "`loaded` is `@/domain/helpers`'s, and is read in JSX the authority renders",
      ) as unknown,
    });
  });

  it.each(TAKEN)('takes the helper beside $id: $what', async ({ lines }) => {
    const app = await appOf(lines);

    expect(compile(app).refusals).toStrictEqual([]);
  });

  it('takes a helper that reads no global that loads code (the control of the rows)', async () => {
    const app = await appOf(['export const loaded = (source: string): string => source;']);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});
