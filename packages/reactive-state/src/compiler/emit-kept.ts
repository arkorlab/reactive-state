import { keptLines, type PrefetchLife, prefetchLines } from './emit-host.ts';

/**
 * What a compile writes of a build whose roots the deployment's cache keeps (`--prefetch-cache
 * remote`). A root it keeps has an entry of three functions. The first reads the session inside
 * `'use cache: private'`, of the prefetch's lifetime — a runtime prefetch includes a private cache,
 * where the session source's I/O and a read of the clock outside one would leave the root out of
 * it — and answers it as the session source answered it, and beside it the session where its roots
 * may be kept (`keptSessionOf`): an application's own before its `expires`. The entry hands the
 * session it may keep, with the props, to the second, outside that private cache, which renders the
 * root inside `'use cache: remote'`, keyed by the two and tagged by buckets of the session
 * (`keptRootTag`) and of its user (`keptUserTag`): Next.js nests neither of the two caches inside
 * the other. The second hands the authority the fence of the user's kept views
 * (`RenderRootOptions.fence`), which the build's `keptFence` answers inside
 * `'use cache: remote'` of its own, keyed by the user alone and tagged by the user's bucket alone,
 * for a day: a random id, made anew where the application's server expired that tag —
 * `expireKeptRootsOfUser`, and `expireKeptRoots` where the authority could not be told — so that
 * the authority answers a view it keeps only where no such expiry came since it kept it, whether or
 * not it was told; every session of the user presents the same. That function is written once, in
 * a module of the build's (`kept-fence.ts`), which every kept root's entry imports: Next.js keys a
 * `'use cache'` function's entry by the function, so one of each entry's own would keep an entry of
 * the cache of its own for the same user, and miss on its own first read — a user has one fence,
 * and one entry, across the roots. It is none of the Server Functions (`server-functions.ts`),
 * whose exports a browser may call: it is given a user's id. None of the entry's three is exported:
 * a caller could else ask the second for another session's render. Where the first answers no
 * session to keep — no session, one past its `expires` — the root is rendered as it comes, nothing
 * of it kept, for the session as the source answered it (`renderRoot`'s `session`): the
 * application's session source is read once a render, inside that private cache, and never outside
 * any cache, where a source that reads the clock would have Next.js abort a runtime prefetch; and
 * an assertion past its `expires` is handed on as it is, for the authority to refuse. Beside the
 * Server Functions every build writes are `expire`, which a page calls in place of the router's
 * refresh for a session that ended, changed or was refused, and whose answer renders the route
 * again; and `forget`, which a page calls once a notice of a view of its user's that changed tells
 * of a root it does not show, and which expires the session's kept roots alone: no view is marked
 * dirty, no fence made anew. Both are written of every such build, whatever roots it keeps, and
 * every root's entry hands both; the fence's module alone is written only where a root is kept.
 */

/**
 * The module of the fence of a user's kept views (`keptFence`), in the compile's output directory,
 * without its extension, `.ts`: what every kept root's entry imports, written only of a build that
 * keeps a root.
 */
export const KEPT_FENCE = 'kept-fence';

/** What the entry of a root the deployment's cache keeps imports of Next.js. */
export const KEPT_IMPORTS: readonly string[] = [
  "import { cacheLife, cacheTag } from 'next/cache';",
  '',
];

/** What a kept root's entry writes of its root. */
export interface KeptRoot {
  /** The component's name, which the entry's default export takes. */
  readonly name: string;
  /** The component's id, as a literal of it. */
  readonly id: string;
  /** The type of the props a page renders the root with; none of a component of no parameter. */
  readonly props: string | undefined;
  /** How long the deployment's cache keeps the render: the prefetch's lifetime. */
  readonly life: PrefetchLife;
  /** The name of the function that keeps it, which no other name of the entry's takes. */
  readonly kept: string;
  /** The name of the function that reads the session it is kept for, which no other name takes. */
  readonly asks: string;
  /**
   * The name the entry imports the build's function that answers the user's fence by
   * (`KEPT_FENCE`), which no other name takes.
   */
  readonly fence: string;
}

/**
 * The body of the function that answers a kept root's fence: a random id inside the deployment's
 * cache, keyed by the user alone (its one argument) and tagged by the user's bucket alone
 * (`keptUserTag`), of a lifetime of its own, whatever profiles the application names. Its
 * `revalidate` and its `expire` are both the day a view is answered for (`RECENT_MS`): past its
 * `revalidate` an entry is a miss, not an answer of before with a refresh behind it — the
 * platform's handler answers none of an entry older than its `revalidate` (`getUseCache`,
 * `upwind/packages/runtime/src/cache/handlers.ts`), as Next.js's built-in handlers do in
 * production — so a shorter `revalidate` would make a new fence, and every view of the user's be
 * evaluated, for a reader back within the day. Kept the day, it gives its place in the cache's
 * scope back after it (`expire`); Next.js refuses only a `revalidate` past the `expire`
 * (`validateAndNormalizeCacheLifeProfile`). Its `stale` is a prefetch's floor (`PREFETCH_FLOORS`):
 * the root's function names its own lifetime, which Next.js keeps over what a nested cache's would
 * lower it to (`explicitStale`, `use-cache-wrapper.js`), so it lowers nothing that function says.
 */
const FENCE_LINES: readonly string[] = [
  "  'use cache: remote';",
  '  cacheLife({ expire: 86_400, revalidate: 86_400, stale: 30 });',
  '  cacheTag(await keptUserTag(user));',
  '  return crypto.randomUUID();',
];

/**
 * The function that answers the fence of a user's kept views, as the build's module of it writes
 * it (`KEPT_FENCE`), after its imports: exported, for every kept root's entry to import.
 */
export const FENCE_FUNCTION: readonly string[] = [
  "/** The fence of `user`'s kept views, the same for every session of the user: a value of the deployment's cache, by the user alone, tagged by the user's bucket, made anew of a random id where that tag was expired, whether or not the authority was told — the authority answers a view it keeps to the same fence alone. One function of the build's, which every kept root's entry imports: Next.js keys an entry by its function, so a user has one fence, and one entry, across the roots. None of the Server Functions, which a browser may call: it is given a user's id. */",
  'export async function keptFence(user: string) {',
  ...FENCE_LINES,
  '}',
  '',
];

/**
 * The import of the build's fence function (`KEPT_FENCE`) a kept root's entry writes, by
 * `specifier`, under `local`: its own name, or another where the component's names take it.
 */
export function fenceImport(local: string, specifier: string): string {
  const named = local === 'keptFence' ? local : `keptFence as ${local}`;
  return `import { ${named} } from ${specifier};`;
}

/**
 * The body of a kept root's entry, after its imports: the export, which renders the root as it
 * comes, for the session the private cache read, where it keeps none; the function that reads the
 * session inside the private cache; and the function that keeps the root, which reads the fence of
 * the user's kept views of the build's function its entry imports (`fenceImport`).
 */
export function keptBody(root: KeptRoot): readonly string[] {
  const { asks, fence, id, kept, life, name, props } = root;
  const asserted = 'session: Parameters<typeof keptRootTag>[0]';
  const exported = props === undefined ? '' : `props: ${props}`;
  const keeping = props === undefined ? asserted : `${asserted}, ${exported}`;
  const handed = props === undefined ? 'session' : 'session, props';
  const field = props === undefined ? 'props: {}' : 'props';
  return [
    `export default async function ${name}(${exported}) {`,
    `  const { read, session } = await ${asks}();`,
    '  return session === null',
    `    ? renderRoot({ component: ${id}, elements, ${field}, session: read, expire, forget, update, view })`,
    `    : ${kept}(${handed});`,
    '}',
    '',
    "/** The request's session as the session source answered it, read once, and that session where the deployment's cache may keep its roots, none where not: read inside a private cache, which a runtime prefetch includes, so that the session source's I/O and the clock are read there, and nowhere else. */",
    `async function ${asks}() {`,
    ...prefetchLines(life),
    '  const read = await requestSession(elements.session);',
    '  return { read, session: keptSessionOf(read) };',
    '}',
    '',
    "/** The root as `session` sees it, kept in the deployment's cache by the session and the props: not exported, so that no caller names another session. */",
    `async function ${kept}(${keeping}) {`,
    ...keptLines(life),
    '  const [rendered] = await globalThis.Promise.all([',
    `    ${fence}(session.user).then((fenced) => renderRoot({ component: ${id}, elements, ${field}, session, prefetchable: true, fence: fenced, expire, forget, update, view })),`,
    '    globalThis.Promise.all([keptRootTag(session), keptUserTag(session.user)]).then((tags) => cacheTag(...tags)),',
    '  ]);',
    '  return rendered;',
    '}',
    '',
  ];
}

/**
 * The `expire` Server Function (`server-functions.ts`): the kept roots of the session the request
 * is of expired, and the route rendered again in the same answer. It is given nothing, so that no
 * caller chooses what it expires: its own session's bucket (`keptRootTag`).
 */
export const EXPIRE_FUNCTION: readonly string[] = [
  '/**',
  " * The roots the deployment's cache keeps of the caller's session expired, and the route rendered",
  " * again in the same answer: what a page asks for in place of the router's refresh, for a session",
  " * that ended, changed or was refused. Of the request's own session and the others of its tag's",
  ' * bucket: it is given nothing, so no caller names another session.',
  ' */',
  'export async function expire(): Promise<void> {',
  '  await expireKeptRoots(elements.session);',
  '  refresh();',
  '}',
  '',
];

/**
 * The `forget` Server Function (`server-functions.ts`): the kept roots of the session the request
 * is of expired, and nothing else — what a page calls once a notice of a view of its user's that
 * changed tells of a root it does not show (`Notices`, `runtime/notices.ts`). By `updateTag`, whose
 * tag of no profile has Next.js let go of every page the browser prefetched and render the route
 * again in the same answer: no `refresh()` is needed. It asks the authority nothing — the views it
 * keeps of the user stay as the notice left them, none marked dirty — and expires the tag of the
 * session's bucket alone (`keptRootTag`), never the user's (`keptUserTag`), which would make a new
 * fence and have every view of the user evaluated again: the kept renders of the bucket's other
 * sessions, about one in 1,024, miss once, and are answered of what the authority keeps. Of no
 * session, or one past its `expires`, it does nothing, and Next.js renders nothing. It is given
 * nothing, so that no caller chooses what it expires. It is written as `expire` is, of every build of
 * `--prefetch-cache remote`, whatever roots it keeps: a root kept private that a link's prefetch
 * carries asks for the view the authority keeps too (`renderRoot`'s `kept`, of an `expire`), whose
 * notices have a page call it, which has the browser let go of its prefetched copies though the
 * deployment keeps none; a build of no such root has no view kept, nothing told, no page that calls
 * it.
 */
export const FORGET_FUNCTION: readonly string[] = [
  '/**',
  " * The roots the deployment's cache keeps of the caller's session expired, and nothing else: what a",
  " * page asks for once its event streams told it that a view of its user's it does not show changed.",
  ' * Next.js lets go of every page the browser prefetched, and renders the route again in the same',
  " * answer. It asks the authority nothing, and expires the tag of the session's bucket alone, never",
  " * the user's, which would make a new fence. It is given nothing, so no caller names another session.",
  ' */',
  'export async function forget(): Promise<void> {',
  '  const session = keptSessionOf(await requestSession(elements.session));',
  '  if (session !== null) updateTag(await keptRootTag(session));',
  '}',
  '',
];
