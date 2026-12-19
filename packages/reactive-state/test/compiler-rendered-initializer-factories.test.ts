import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** What `useDraft` declares, what the board hands it, and whether the board stays shared. */
interface Row {
  readonly label: string;
  readonly wrapper: string;
  readonly initial: string;
  readonly shared: boolean;
  /** Whether the hook imports `init` from a module of its own. */
  readonly importedInit?: boolean;
}

describe('initializers returned by factories supplied to native state hooks', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      local: 'const [stored] = useState(() => makeInitial);',
      initial: 'stored',
      factory: '() => Date.now()',
      shared: false,
    },
    {
      local: 'const [stored] = useState(makeInitial);',
      initial: 'stored',
      factory: '() => () => Date.now()',
      shared: false,
    },
    {
      local: 'const [stored] = useState({read: makeInitial});',
      initial: 'stored.read',
      factory: '() => Date.now()',
      shared: false,
    },
    {
      local: 'const [stored] = useState(() => ({read: makeInitial}));',
      initial: 'stored.read',
      factory: '() => Date.now()',
      shared: false,
    },
    {
      local: 'const choices: (() => number)[] = []; choices.push(makeInitial);',
      initial: 'choices[0]!',
      factory: '() => Date.now()',
      shared: false,
    },
    {
      local:
        'const choices: (() => number)[] = []; const alias = choices; alias.splice(0, 0, makeInitial);',
      initial: "choices['0']!",
      factory: '() => Date.now()',
      shared: false,
    },
    {
      local: 'let choices: (() => number)[] = []; choices.push(makeInitial);',
      initial: 'choices[0]',
      factory: '() => Number(Date.now())',
      shared: false,
    },
    {
      local: 'const choices = [ {read: () => 0} ]; choices.fill({read: makeInitial});',
      initial: 'choices[0]!.read',
      factory: '() => Date.now()',
      shared: false,
    },
    {
      local: 'const opts = {initial: () => 0}; opts.initial = makeInitial;',
      initial: 'opts.initial',
      factory: '() => Date.now()',
      shared: false,
    },
    { initial: 'makeInitial()', factory: '() => () => Date.now()', shared: false },
    {
      initial: 'makeInitial().initial',
      factory: '() => ({ initial: () => Date.now() })',
      shared: false,
    },
    { initial: 'makeInitial()[0]', factory: '() => [() => Date.now()]', shared: false },
    {
      initial: 'makeInitial()().initial',
      factory: '() => () => ({ initial: () => Date.now() })',
      shared: false,
    },
    { initial: 'makeInitial()()', factory: '() => () => () => Date.now()', shared: false },
    {
      initial:
        '() => (flag ? makeInitial : [() => (read: () => number) => read()].at(0)!)()(readClock)',
      factory: '() => (read: () => number) => read',
      shared: false,
    },
    {
      initial: 'makeInitial(readClock)',
      factory: '(read: () => number) => () => read()',
      shared: false,
    },
    {
      initial: '() => makeInitial()(readClock)',
      factory: '() => (read: () => number) => read()',
      shared: false,
    },
  ])('judges $initial with factory $factory', async ({ initial, factory, local = '', shared }) => {
    const app = await application({
      'hooks/use-draft.ts': [
        "import {useState} from 'react';",
        'export function useDraft(makeInitial, readClock: () => number, flag: boolean) {',
        local,
        `return useState(${initial}); }`,
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {useDraft} from '@/hooks/use-draft';",
        'export default function PublicBoard({projectId}: {projectId: string}) {',
        `const [draft] = useDraft(${factory}, () => Date.now(), projectId === 'special');`,
        'return <p>{typeof draft} {projectId}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);
    expect(
      result.manifest?.routes.find((route) => route.route === '/boards/[projectId]'),
    ).toMatchObject({ shared });
  });

  const rest = '(...args: [() => number]) { return useState(...args); }';
  const tuple =
    '(initial: () => number) { const args = [initial] as const; return useState(...args); }';
  const reducer =
    '(read: () => number) { const args = [(n: number) => n, read, (seed: () => number) => seed()] as const;' +
    ' const [value] = useReducer(...args); return useState(value); }';
  const storedReader =
    '(read: () => number) { const [initial] = useReducer((v: () => number) => v, read); return useState(initial); }';
  const initializedReader =
    '(read: () => number) { const [initial] = useReducer((v: () => number) => v, read, seed => () => seed()); return useState(initial); }';
  const repeated =
    '(read: () => number, init: (read: () => number) => number) { const tail = [init] as const;' +
    ' const [a] = useReducer((n: number) => n, read, ...tail);' +
    ' const [b] = useReducer((n: number) => n, () => 42, ...tail); return useState(a + b); }';
  const saved =
    '(read: () => number) { const args = [read, []] as const; return useState(useCallback(...args)); }';
  const opaque =
    '(initial: () => number) { const args = Object.freeze([initial] as const); return useState(...args); }';

  it.each<Row>([
    { label: 'rest clock', wrapper: rest, initial: '() => Date.now()', shared: false },
    { label: 'rest stable', wrapper: rest, initial: '() => 42', shared: true },
    { label: 'tuple clock', wrapper: tuple, initial: '() => Date.now()', shared: false },
    { label: 'tuple stable', wrapper: tuple, initial: '() => 42', shared: true },
    { label: 'reducer seed clock', wrapper: reducer, initial: '() => Date.now()', shared: false },
    { label: 'reducer seed stable', wrapper: reducer, initial: '() => 42', shared: true },
    {
      label: 'reused initializer with both reducer seeds',
      wrapper: repeated,
      initial: '() => Date.now(), (read: () => number) => read()',
      shared: false,
    },
    {
      label: 'stored callable reducer state',
      wrapper: storedReader,
      initial: '() => Date.now()',
      shared: false,
    },
    {
      label: 'stable callable reducer state',
      wrapper: storedReader,
      initial: '() => 7',
      shared: true,
    },
    {
      label: 'initialized callable reducer state',
      wrapper: initializedReader,
      initial: '() => Date.now()',
      shared: false,
    },
    {
      label: 'stable initialized reducer state',
      wrapper: initializedReader,
      initial: '() => 7',
      shared: true,
    },
    {
      label: 'omitted reducer initializer through undefined',
      wrapper:
        '(read: () => number) { const [initial] = useReducer((v: () => number) => v, read, undefined); return useState(initial); }',
      initial: '() => Date.now()',
      shared: false,
    },
    {
      label: 'member of initialized reducer state',
      wrapper:
        '(read: () => number) { const [initial] = useReducer((v: {read: () => number}) => v, read, seed => ({read: seed})); return useState(initial.read); }',
      initial: '() => Date.now()',
      shared: false,
    },
    {
      label: 'opaque callable reducer result',
      wrapper:
        '(read: () => number) { const [initial] = useReducer((v: () => number) => v, read, seed => seed.bind(null)); return useState(initial); }',
      initial: '() => Date.now()',
      shared: false,
    },
    {
      label: 'rest-spread callable reducer state',
      wrapper:
        '(read: () => number) {function state(...args: [(value: () => number) => () => number, () => number]) {return useReducer(...args);} const [initial] = state(v => v, read); return useState(initial);}',
      initial: '() => Date.now()',
      shared: false,
    },
    {
      label: 'reducer seed before an explicit undefined after a spread',
      wrapper:
        '(read: () => number) {function useReduced(...args: [(v: () => number) => () => number, () => number]) {return useReducer(...args, undefined);} const [initial] = useReduced(v => v, read); return useState(initial);}',
      initial: '() => Date.now()',
      shared: false,
    },
    { label: 'saved initializer', wrapper: saved, initial: '() => Date.now()', shared: false },
    { label: 'opaque tuple', wrapper: opaque, initial: '() => Date.now()', shared: false },
  ])(
    'uses runtime argument positions for $label',
    async ({ wrapper, initial, shared, importedInit = false }) => {
      const app = await application({
        ...(importedInit && {
          'hooks/reducer-init.ts': 'export function init() {return () => 7;}',
        }),
        'hooks/use-draft.ts': [
          "import {useState, useReducer, useCallback} from 'react';",
          importedInit ? "import {init} from './reducer-init';" : '',
          `export function useDraft${wrapper}`,
        ].join('\n'),
        'components/public-board.reactive.tsx': [
          "import {useDraft} from '@/hooks/use-draft';",
          'export default function PublicBoard({projectId}: {projectId: string}) {',
          `const [draft] = useDraft(${initial});`,
          "return <p>{typeof draft === 'function' ? 'ready' : draft} {projectId}</p>; }",
        ].join('\n'),
      });
      apps.push(app);
      const result = compile(app);

      expect(result.refusals).toStrictEqual([]);
      expect(
        result.manifest?.routes.find((route) => route.route === '/boards/[projectId]'),
      ).toMatchObject({ shared });
    },
  );
});
