import {
  type ComponentProgram,
  componentRef,
  moduleRef,
  PROTOCOL_VERSION,
  type RenderScope,
  type RootRequest,
} from '../../src/program.ts';
import { currentUser } from '../../src/server/index.ts';
import { BUILD } from '../support/todo-app/build.ts';

/**
 * A root whose render defers a slow part, for the suites that read whether a render's answer
 * reaches its caller before its parts begin: a board every viewer sees alike — a shared child, whose
 * generation the object writes in its SQLite as the first step renders it — and the viewer's part
 * inside a `<Suspense>`, whose step is synchronous work of the root's `ms`, as a step that reads
 * SQLite alone is. The part says when its step begins in `happened`, which a suite says what else
 * happened in, in the order it did: the object runs in the suite's own isolate, and no clock is
 * read for the order — a wall clock that steps would misorder it. The board reads the counter
 * `main` as the application it is registered beside reads it (`slowProgramsOf`).
 */

const SUSPENSE = moduleRef('react', 'Suspense');

/** What the slow part, and a suite beside it, did, in the order they did it. */
export const happened: string[] = [];

/** A component of the test build, with no state and no write. */
function program(
  component: string,
  evaluate: (props: Readonly<Record<string, unknown>>, $: RenderScope) => unknown,
  shareable = false,
): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate,
    protocolVersion: PROTOCOL_VERSION,
    ...(shareable && { shareable: true }),
    updaters: {},
    writable: [],
  };
}

/** How an application reads the count of the counter `main`: none of a counter there is not. */
export type CountOfMain = () => Promise<number | undefined>;

/** The counter every viewer sees alike, of `countOf`: a shared child of the slow root. */
function boardOf(countOf: CountOfMain): ComponentProgram {
  return program(
    'components/slow-board',
    async (_props, $) => $.h('p', null, `count: ${String(await countOf())}`),
    true,
  );
}

/** The viewer's part: work that never yields, `ms` long, said as it begins. */
const slowPart = program('components/slow-part', async (props, $) => {
  const user = await currentUser();
  happened.push('step began');
  const began = Date.now();
  while (Date.now() - began < Number(props['ms'])) {
    // Nothing yields, as reads of the object's SQLite alone never do.
  }
  return $.h('p', null, user?.id ?? '');
});

/**
 * A cold shareable child whose synchronous work must begin after the caller receives its root, of
 * `countOf`.
 */
function slowSharedOf(countOf: CountOfMain): ComponentProgram {
  return program(
    'components/slow-shared-child',
    async (props, $) => {
      happened.push('shared step began');
      let sum = 0;
      for (let step = 0; step < Number(props['steps']); step += 1) sum += step;
      return $.h('p', null, `${String(await countOf())}:${String(sum)}`);
    },
    true,
  );
}

const sharedHub = program('components/slow-shared-hub', (props, $) => {
  return $.h(
    SUSPENSE,
    { fallback: 'Loading shared child' },
    $.h(componentRef('components/slow-shared-child'), { steps: props['steps'] }),
  );
});

/** The board, and the viewer's slow part inside a `<Suspense>`. */
const slowHub = program('components/slow-hub', (props, $) => {
  const part = $.h(componentRef(slowPart.component), { ms: props['ms'] });
  return $.h(
    'main',
    null,
    $.h(componentRef('components/slow-board'), {}),
    $.h(SUSPENSE, { fallback: null }, part),
  );
});

/**
 * The slow root's programs, as the suites' Worker registers them beside an application's: its
 * board and its shareable child read the counter `main` of `countOf`.
 */
export function slowProgramsOf(countOf: CountOfMain): readonly ComponentProgram[] {
  return [boardOf(countOf), slowPart, slowHub, slowSharedOf(countOf), sharedHub];
}

/** The slow root, asked to defer unless `defer` says not, its part's step `ms` long. */
export function slowRoot(ms: number, defer = true): RootRequest {
  return { build: BUILD, component: slowHub.component, props: { ms }, ...(defer && { defer }) };
}

/** A root whose cold shareable child is directly inside a deferred boundary. */
export function sharedSlowRoot(steps: number): RootRequest {
  return { build: BUILD, component: sharedHub.component, props: { steps }, defer: true };
}
