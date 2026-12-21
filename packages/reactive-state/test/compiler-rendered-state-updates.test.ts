import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** What a hook's state and its update are, what it returns, and how the board is judged. */
interface Case {
  readonly state: string;
  /** What the hook runs after its state. */
  readonly statement?: string;
  /** What the hook returns, where it is not `draft`. */
  readonly result?: string;
  /** What the board runs of the hook, where it does not only call it with `read`. */
  readonly caller?: string;
  readonly read: string;
  readonly shared: boolean;
  /** What the board's reason says, where a row checks it. */
  readonly reason?: string;
}

describe('native state updates reached during the initial render', () => {
  const { apps, compile } = compilerApplications();
  const state = 'const [draft, setDraft] = useState<number | null>(null);';
  const update = 'if (draft === null) setDraft(() => read());';
  const seed = 'const [draft, setDraft] = useState(() => ({read, ready: false}));';
  const reducer =
    'const [draft, send] = useReducer((_prior, action: () => number) => action(), null);';
  const read = '() => Date.now()';
  const fixed = '() => 7';
  const cases: readonly Case[] = [
    { state, statement: update, read, shared: false },
    { state, statement: update, read: fixed, shared: true },
    {
      state,
      statement: 'const save = setDraft; if (draft === null) save(read);',
      read,
      shared: false,
    },
    {
      state,
      statement:
        'function apply(save, next) {save(next);} if (draft === null) apply(setDraft, read);',
      read,
      shared: false,
    },
    {
      state: seed,
      statement:
        'if (!draft.ready) setDraft(prev => ({read: prev.read, ready: Boolean(prev.read())}));',
      result: 'String(draft.ready)',
      read,
      shared: false,
    },
    {
      state: 'const [draft, setDraft] = useState<null | (() => number)>(null);',
      statement: 'if (draft === null) setDraft(() => read);',
      result: 'draft?.()',
      read,
      shared: false,
    },
    {
      state: 'const [draft, setDraft] = useState<React.ReactNode>(null);',
      statement: 'if (draft === null) setDraft(<Clock/>);',
      result: 'draft',
      read,
      shared: false,
    },
    { state: reducer, statement: 'if (draft === null) send(read);', read, shared: false },
    { state: reducer, statement: 'if (draft === null) send(read);', read: fixed, shared: true },
    {
      state,
      result: '[draft, setDraft] as const',
      caller:
        'const [draft, set] = useDraft(() => 1); const fill = draft ?? set(() => Date.now());',
      read,
      shared: false,
    },
    {
      state,
      result: '[draft, setDraft] as const',
      caller: 'const [draft, set] = useDraft(() => 1); const fill = draft ?? set(() => 7);',
      read: fixed,
      shared: true,
    },
  ];

  it.each(cases)('checks $state with $read (%#)', async (variant) => {
    const app = await application({
      'hooks/use-draft.tsx': [
        "import {useEffect, useReducer, useState} from 'react';",
        'export function useDraft(read: () => number) {',
        'useState(true);',
        'const Clock = () => <time>{read()}</time>;',
        variant.state,
        variant.statement ?? '',
        `return ${variant.result ?? 'draft'}; }`,
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {useDraft} from '@/hooks/use-draft';",
        'export default function Board({projectId}: {projectId: string}) {',
        variant.caller ?? `const draft = useDraft(${variant.read});`,
        'return <main>{draft}{projectId}</main>; }',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);
    const privateReason = expect.stringContaining(variant.reason ?? '');

    expect(result.refusals).toStrictEqual([]);
    expect(
      result.manifest?.routes.find(({ route }) => route === '/boards/[projectId]'),
    ).toMatchObject({
      shared: variant.shared,
      ...(variant.reason !== undefined && { private: privateReason }),
    });
  });
});
