import { describe, expect, it } from 'vitest';

import { SHARING_OFF } from '../src/compiler/emit-host.ts';
import { requestRouteLines } from '../src/compiler/request-routes.ts';
import type { PlainRouteRegistration, RouteRegistration } from '../src/routing.ts';

/**
 * What a build says of the routes the server renders for each request (`request-routes.ts`): a line
 * of each reason, with the routes it is of; none of a route every visitor shares, of a shell, of a
 * route of no reactive root, nor where the application turned sharing off.
 */

const OPENING =
  '@arkorlab/reactive-state: the server renders these routes for each request, as no one document serves every visitor:';

/** A route as the compile registers one, `overrides` over one of the request's of no reason. */
function route(name: string, overrides: Partial<RouteRegistration> = {}): RouteRegistration {
  return {
    blocking: false,
    middleware: [],
    page: `${name.slice(1)}/page.tsx`,
    params: [],
    props: {},
    root: 'components/board',
    route: name,
    shared: false,
    ...overrides,
  };
}

/** A route handler under route middleware, of no reactive root. */
const HANDLER: PlainRouteRegistration = {
  file: 'api/items/route.ts',
  middleware: [''],
  params: [],
  plain: 'handler',
  route: '/api/items',
};

const LIBRARY =
  '`app/layout.tsx` reads `clsx` of `clsx`, a library whose code the compile does not read';
const IDENTITY = "`components/board` reads the session's identity (`currentUser`)";

describe('what a build says of the routes the server renders for each request', () => {
  it.each([
    { routes: [], what: 'no route' },
    { routes: [route('/a', { shared: true })], what: 'a route every visitor shares' },
    {
      routes: [route('/a', { private: IDENTITY, shell: { child: 'components/a', props: {} } })],
      what: 'a shell',
    },
    { routes: [HANDLER], what: 'a route of no reactive root' },
    { routes: [route('/a', { private: SHARING_OFF })], what: 'an application of no sharing' },
  ])('says nothing of $what', ({ routes }) => {
    expect(requestRouteLines(routes)).toStrictEqual([]);
  });

  it('says each reason once, with the routes it is of, in the order they are registered', () => {
    expect(
      requestRouteLines([
        route('/a', { private: LIBRARY }),
        route('/b', { shared: true }),
        route('/c', { private: IDENTITY }),
        route('/d', { private: LIBRARY }),
      ]),
    ).toStrictEqual([OPENING, `- /a, /d: ${LIBRARY}`, `- /c: ${IDENTITY}`]);
  });

  it('says why a route is no shell either, where that is another reason', () => {
    const state = '`components/board` holds a state, which each session’s frame carries';

    expect(
      requestRouteLines([
        route('/a', { private: IDENTITY, unshelled: state }),
        route('/b', { private: LIBRARY, unshelled: LIBRARY }),
      ]),
    ).toStrictEqual([OPENING, `- /a: ${IDENTITY}; and is no shell: ${state}`, `- /b: ${LIBRARY}`]);
  });

  it.each([
    { named: '/0, /1, /2, /3, /4', routes: 5 },
    { named: '/0, /1, /2, /3, /4 and 1 more', routes: 6 },
    { named: '/0, /1, /2, /3, /4 and 2 more', routes: 7 },
  ])('names the first five of $routes routes of a reason, and counts the rest', (row) => {
    const routes = Array.from({ length: row.routes }, (_each, index) =>
      route(`/${String(index)}`, { private: LIBRARY }),
    );

    expect(requestRouteLines(routes)).toStrictEqual([OPENING, `- ${row.named}: ${LIBRARY}`]);
  });
});
