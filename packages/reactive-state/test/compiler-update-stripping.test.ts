import { describe, expect, it } from 'vitest';

import type { Compiled } from '../src/compiler/index.ts';
import { type Application, application, output, source, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * An update, a component's or a hook's, is copied into the program the authority runs, which Node
 * loads with its types stripped and nothing more: what it cannot strip would keep every program from
 * loading, so an update of one is refused, as the server part is. An assertion around the update is
 * no part of it.
 */

const HOOK = 'hooks/use-estimate.ts';
/** The program of the component that calls the hook, as the compile writes it. */
const PROGRAM = 'components/todo-editor.authority.mts';
const UPDATE = 'current => addEstimate(current, step)';

/** An update Node cannot strip the types of, and what the compile names of it. */
const REFUSED = [
  {
    named: 'assertion in angle brackets',
    update: 'current => <number>addEstimate(current, step)',
  },
  {
    named: '`enum`',
    update: '(current) => { enum Step { One = 1 } return addEstimate(current, step * Step.One); }',
  },
  {
    named: 'parameter property',
    update:
      '(current) => { class Step { constructor(readonly by: number) {} } return addEstimate(current, new Step(step).by); }',
  },
] as const;

describe('an update the authority runs with its types stripped', () => {
  const { apps, compile } = compilerApplications();

  /** The fixture compiled, the update its hook gives its setter written as `update`. */
  async function compiledWith(update: string): Promise<{
    readonly app: Application;
    readonly compiled: Compiled;
  }> {
    const app = await application({ [HOOK]: variant(await source(HOOK), UPDATE, update) });
    apps.push(app);
    return { app, compiled: compile(app) };
  }

  /** The line that registers the hook's update, written as `update`, in the authority's program. */
  async function registered(update: string): Promise<readonly string[]> {
    const { app, compiled } = await compiledWith(update);
    return output(compiled, app, PROGRAM)
      .split('\n')
      .filter((line) => line.includes('useEstimate#0.estimate') && line.includes('kind: "apply"'));
  }

  it.each(REFUSED)('is refused of a hook’s $named', async ({ named, update }) => {
    const { compiled } = await compiledWith(update);

    const [refusal, ...more] = compiled.refusals;

    expect(more).toStrictEqual([]);
    expect(refusal?.message).toContain('hooks/use-estimate.ts:');
    expect(refusal?.message).toContain(
      'An update, on the authority, is run with its types stripped',
    );
    expect(refusal?.message).toContain(named);
  });

  it('is the one written bare, where an assertion in angle brackets is around it', async () => {
    const bare = await registered(UPDATE);

    expect(bare).toHaveLength(1);
    await expect(registered(`<(current: number) => number>(${UPDATE})`)).resolves.toStrictEqual(
      bare,
    );
  });
});
