import { describe, expect, it } from 'vitest';

import { application, type Application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Arguments finish executing before a constructor selects a member of an earlier argument. */
describe('metadata argument execution', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    '(() => { argument.value = items; })()',
    '(function() { argument.value = items; })()',
    'change()',
    'actions.change()',
    'defaults()',
    'defaults(undefined)',
    'deferred()',
  ])('refuses a constructor argument executing a write: %s', async (expression) => {
    const app = await fixture(expression);
    apps.push(app);

    expect(compile(app).refusals.map((refusal) => refusal.reason)).toStrictEqual([
      expect.stringContaining('flags differ between the browser'),
    ]);
  });

  it.each(['(() => 0)()', 'pure()', 'Number("0")', 'local()'])(
    'keeps pure argument execution: %s',
    async (expression) => {
      const app = await fixture(expression);
      apps.push(app);

      expect(compile(app).refusals).toStrictEqual([]);
    },
  );

  /**
   * A closure that writes the holder is a use the compile cannot prove never runs before the
   * constructor reads the holder, as for an entry of a rest array. The call here runs none of them,
   * so refusing is conservative, never wrong.
   */
  it.each(['() => { argument.value = items; }', 'defaults([])'])(
    'refuses a writer it cannot prove suspended: %s',
    async (expression) => {
      const app = await fixture(expression);
      apps.push(app);

      expect(compile(app).refusals.map((refusal) => refusal.reason)).toStrictEqual([
        expect.stringContaining('flags differ between the browser'),
      ]);
    },
  );
});

/** What the second argument can run, declared beside the call only where the expression names it. */
const DECLARATIONS: Readonly<Record<string, string>> = {
  change: 'function change() { argument.value = items; }',
  actions: 'const actions = {change() { argument.value = items; }};',
  defaults: 'function* defaults(value = (argument.value = items)) { yield value; }',
  deferred: 'function* deferred() { argument.value = items; }',
  pure: 'function pure() { return 0; }',
  local: 'function local() { const values: number[] = []; values.push(1); return values.length; }',
};

/** The second argument can replace the first argument's selected constructor result. */
async function fixture(expression: string): Promise<Application> {
  const declared = Object.entries(DECLARATIONS)
    .filter(([name]) => expression.includes(name))
    .map(([, declaration]) => declaration);
  const body = [
    'class Identity { constructor({value}: {value: string[]}, _ignored?: unknown) { return value; } }',
    'const argument = {value: [] as string[]};',
    ...declared,
    `return String(Object.isFrozen(new Identity(argument, ${expression})));`,
  ].join('\n');
  return application({
    'domain/argument-execution.ts': `export function label(items: string[]): string { ${body} }`,
    'components/argument-execution.reactive.tsx': [
      "import { useReactiveState } from 'framework/react';",
      "import TodoCommands from '@/components/todo-commands.reactive';",
      "import { label } from '@/domain/argument-execution';",
      'export default function ArgumentExecution({projectId, first}: {projectId: string; first: string[]}) {',
      '  const [items, setItems] = useReactiveState(first);',
      '  return <section><button onClick={() => setItems([])}>clear</button><TodoCommands projectId={projectId} id={label(items)} /></section>;',
      '}',
    ].join('\n'),
  });
}
