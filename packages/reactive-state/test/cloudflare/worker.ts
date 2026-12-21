import { eq } from 'drizzle-orm';

import { connect, orm } from '@/db';

export { RowsAuthority } from './d1-where-fixture.ts';
export { ExternalAuthority } from './external-store-fixture.ts';
export { PruneReportingAuthority, ReportingAuthority } from './on-error-fixture.ts';
export {
  ApartAuthority,
  ArmFailsAuthority,
  HungStartAuthority,
  SlowStartAuthority,
  ZeroConfigAuthority,
} from './zero-config-fixture.ts';

import type { Application } from '../../src/authority/model.ts';
import { authorityObject } from '../../src/cloudflare/index.ts';
import { type ComponentProgram, PROTOCOL_VERSION } from '../../src/program.ts';
import type { MiddlewareProgram, RouteRegistration } from '../../src/routing.ts';
import { forbidden } from '../../src/server/index.ts';
import { propertyPrograms, propertyRoute } from '../support/property-consumers.ts';
import { BUILD, IDLE_POLL_MS } from '../support/todo-app/build.ts';
import { application } from '../support/todo-app/programs.ts';
import { counters } from '../support/todo-app/schema.ts';
import { suspendedWorkspaceProgram } from '../support/todo-app/workspace.ts';
import { type CountOfMain, slowProgramsOf } from './slow-parts.ts';

/**
 * The Worker the Durable Object's suites run in: the authority for the test application of
 * Drizzle in D1 — its programs and its server operations, as a compile registers them, and its
 * database of the suite's D1, `REACTIVE_D1`, imported through `@/db` (`tsconfig.json`) and
 * connected of each object's environment as it starts, as an application's object does — and
 * nothing else of its own but a root whose deferred part is slow (`slow-parts.ts`). A suite makes
 * the D1 anew before it calls an object (`opened()` of `helpers.ts`). An object reads the log of
 * the application's tables when the suite says so (`poke()`) or after a write of its own: its poll
 * is a minute away, which no test waits for.
 *
 * It registers two routes, each a shared view as a compile registers one: `/counters/[id]`, whose
 * root shows a counter's count to every visitor and refuses a counter there is not; and
 * `/guarded/[id]`, whose middleware's guard refuses one there is not before its root — the same
 * board, under a name of its own, as a root is one route's — is evaluated.
 */

/** Of a counter by its id: its count, or none of a counter there is not. */
type CounterOf = (id: string) => Promise<{ readonly count: number } | undefined>;

/** The routes the Worker registers, their roots and their guard, of how a counter is read. */
interface Routed {
  readonly middleware: Readonly<Record<string, MiddlewareProgram>>;
  readonly programs: readonly ComponentProgram[];
  readonly routes: readonly RouteRegistration[];
}

const counterRoute: RouteRegistration = {
  blocking: true,
  middleware: [],
  page: 'counters/[id]/page.tsx',
  params: ['id'],
  props: { id: 'id' },
  root: 'components/counter-board',
  route: '/counters/[id]',
  shared: true,
};

const guardedRoute: RouteRegistration = {
  ...counterRoute,
  guarded: true,
  middleware: ['guarded'],
  page: 'guarded/[id]/page.tsx',
  root: 'components/guarded-board',
  route: '/guarded/[id]',
};

/**
 * The two routes, of `readCounter`: the counters' board, which refuses a counter there is not; the
 * same board under a name of its own, `/guarded/[id]`'s root; and that route's guard, which refuses
 * a counter there is not before its root is evaluated.
 */
function routedOf(readCounter: CounterOf): Routed {
  const counterBoard: ComponentProgram = {
    buildId: BUILD,
    component: counterRoute.root,
    evaluate: async (props, $) => {
      const counter = await readCounter(String(props['id']));
      if (counter === undefined) {
        forbidden();
      }
      return $.h('p', null, `count: ${String(counter.count)}`);
    },
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
  const guardedMiddleware: MiddlewareProgram = {
    buildId: BUILD,
    guard: async ({ params }) => {
      if ((await readCounter(params['id'] ?? '')) === undefined) {
        forbidden();
      }
    },
    id: 'guarded',
    protocolVersion: PROTOCOL_VERSION,
  };
  return {
    middleware: { guarded: guardedMiddleware },
    programs: [counterBoard, { ...counterBoard, component: guardedRoute.root }],
    routes: [counterRoute, guardedRoute],
  };
}

/** A counter of the test application's, by a statement of its Drizzle. */
async function counterOf(id: string): Promise<{ readonly count: number } | undefined> {
  const [counter] = await orm
    .select({ count: counters.count })
    .from(counters)
    .where(eq(counters.id, id));
  return counter;
}

const countOfMain: CountOfMain = async () => (await counterOf('main'))?.count;

/** The test application, with the Worker's routes and its slow root. */
const testApplication: Application = (() => {
  const routed = routedOf(counterOf);
  return {
    ...application,
    middleware: routed.middleware,
    programs: [
      ...application.programs,
      ...routed.programs,
      ...propertyPrograms,
      suspendedWorkspaceProgram,
      ...slowProgramsOf(countOfMain),
    ],
    routes: [...routed.routes, propertyRoute],
  };
})();

/**
 * The object of `app`, which connects the test application's database to the D1 of its
 * environment as it starts, and reads the log of its tables only when told to or after a write of
 * its own.
 */
function objectOf(app: Application) {
  return class extends authorityObject(app, { externalPollMs: IDLE_POLL_MS }) {
    constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
      connect(env.REACTIVE_D1);
      super(ctx, env);
    }
  };
}

export const TestAuthority = objectOf(testApplication);

/** The same application with no view shared (`shareViews: false`): each rendered for its request. */
export const UnsharedAuthority = objectOf({ ...testApplication, shareViews: false });

/** The same application signing its users in itself (`sessions: 'asserted'`): no demo sign-in. */
export const AssertedAuthority = objectOf({ ...testApplication, sessions: 'asserted' });

/**
 * The same application, of an object that knows no site, as one deployed of no
 * `REACTIVE_SITE_URL` is: no view of it is shared.
 */
export class SitelessAuthority extends objectOf(testApplication) {
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, { ...env, REACTIVE_SITE_URL: '' });
  }
}

/**
 * The Worker's own answer: at `/coded`, the request's body sent back as it is (`encodeBody:
 * 'manual'`) under the `Content-Encoding` `?coding=` says, for `coding.test.ts` to read through
 * workerd's own `fetch`; nothing anywhere else.
 */
// eslint-disable-next-line import-x/no-default-export -- a Worker module's own shape
export default {
  fetch: (request) => {
    const url = new URL(request.url);
    const coding = url.searchParams.get('coding');
    if (coding === null || url.pathname !== '/coded') {
      return new Response(null, { status: 404 });
    }
    return new Response(request.body, {
      encodeBody: 'manual',
      headers: { 'content-encoding': coding, 'content-type': 'text/html' },
    });
  },
} satisfies ExportedHandler;
