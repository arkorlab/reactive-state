import { describe, expect, it } from 'vitest';

import { application, type Application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const MEMBER =
  'constructor(...[{ value }]: [{ value: string[] }, ...unknown[]]) { return value as unknown as Box; }';
const NESTED =
  'constructor(...[{ inner: { value } }]: [{ inner: { value: string[] } }]) { return value as unknown as Box; }';
const SHELL = 'constructor(...values: unknown[]) { return values as unknown as Box; }';
const FALLBACK =
  'constructor(...[{ value } = holder]: [{ value: string[] }?]) { return value as unknown as Box; }';

describe('metadata from nested constructor rest bindings', () => {
  const { apps, compile } = compilerApplications();

  const cases = [
    [
      'member replaced before constructor',
      MEMBER,
      'const holder={value:[] as string[]}; holder.value=items;',
      'holder',
      true,
    ],
    [
      'write through holder alias',
      MEMBER,
      'const holder={value:[] as string[]}; const alias=holder; alias.value=items;',
      'holder',
      true,
    ],
    [
      'conditional write',
      MEMBER,
      'const holder={value:[] as string[]}; if(items.length) holder.value=items;',
      'holder',
      true,
    ],
    [
      'callee can mutate the holder',
      MEMBER,
      'const holder={value:[] as string[]}; function replace(h:{value:string[]}){h.value=items;} replace(holder);',
      'holder',
      true,
    ],
    [
      'later actual writes the captured holder',
      MEMBER,
      'const holder={value:[] as string[]};',
      'holder, holder.value=items',
      true,
    ],
    ['unchanged literal actual', MEMBER, '', '{value:[] as string[]}', false],
    ['unchanged saved actual', MEMBER, 'const holder={value:[] as string[]};', 'holder', false],
    [
      'saved actual receives reactive member',
      MEMBER,
      'const holder={value:items};',
      'holder',
      true,
    ],
    [
      'direct rest argument array shell is fresh',
      SHELL,
      'const holder={value:[] as string[]}; holder.value=items;',
      'holder',
      false,
    ],
    [
      'nested selected alias mutated after the outer literal',
      NESTED,
      'const inner={value:[] as string[]}; const outer={inner}; inner.value=items;',
      'outer',
      true,
    ],
    ['nested fresh literal', NESTED, '', '{inner:{value:[] as string[]}}', false],
    [
      'nested saved fresh literal',
      NESTED,
      'const inner={value:[] as string[]}; const outer={inner};',
      'outer',
      false,
    ],
    [
      'an omitted entry defaults to the changed holder',
      FALLBACK,
      'const holder={value:[] as string[]}; holder.value=items;',
      '',
      true,
    ],
    [
      'an omitted entry defaults to an intact holder',
      FALLBACK,
      'const holder={value:[] as string[]};',
      '',
      false,
    ],
  ] as const;

  it.each(cases.map(([name, ...input]) => ({ name, input })))('$name', async ({ input }) => {
    const [constructor, setup, args, refuses] = input;
    const app = await fixture(
      `${setup} class Box { ${constructor} } return String(Object.isFrozen(new Box(${args})));`,
    );
    apps.push(app);

    const reasons = compile(app).refusals.map((refusal) => refusal.reason);

    expect(reasons).toHaveLength(refuses ? 1 : 0);
    expect(reasons.every((reason) => reason.includes('flags differ between the browser'))).toBe(
      true,
    );
  });
});

/** A dynamic site whose shared helper can compare browser and authority input flags. */
async function fixture(body: string): Promise<Application> {
  return application({
    'domain/rest-metadata.ts': `export function label(items: string[]): string { ${body} }\n`,
    'components/rest-metadata.reactive.tsx': [
      "import { useReactiveState } from 'framework/react';",
      "import TodoCommands from '@/components/todo-commands.reactive';",
      "import { label } from '@/domain/rest-metadata';",
      'export default function ConstructorIdentity({ projectId, first }: { projectId: string; first: string[] }) {',
      '  const [items, setItems] = useReactiveState(first);',
      '  return <section><button onClick={() => setItems([])}>clear</button><TodoCommands projectId={projectId} id={label(items)} /></section>;',
      '}',
    ].join('\n'),
  });
}
