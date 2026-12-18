import path from 'node:path';

import { type AppInput, GENERATED_ELEMENTS, NEXT } from './emit-app.ts';
import { header } from './emit-authority.ts';
import { EXPIRE_FUNCTION, FENCE_FUNCTION, FORGET_FUNCTION, KEPT_FENCE } from './emit-kept.ts';
import { SHARED_CHILD, SHELL_OUTER } from './shared-child.ts';

const APPLICATION = "the application's components";
const ELEMENTS_IMPORT = "import { elements } from './elements';";

/**
 * The cached component a shared child's rendering renders through (`shared-child.tsx`): Next.js
 * keeps its rendering (`'use cache'`) for every request, viewer and route of the deployment — of
 * the child and its rendering's digest alone, which never name another rendering, so no tag
 * invalidates it. Rendered once again a day on, of the tree the render that names it keeps, and let
 * go of a week on — `expire` past `revalidate`, as Next.js holds them to — once no render names it.
 * A browser keeps it no longer than any request's answer (`stale`).
 */
function emitSharedChild(): string {
  return [
    header(APPLICATION, 'components'),
    "import { cacheLife } from 'next/cache';",
    '',
    `import { renderSharedChild } from '${NEXT}';`,
    ELEMENTS_IMPORT,
    '',
    'export async function SharedChild({ child, digest }: { readonly child: string; readonly digest: string }) {',
    "  'use cache';",
    '  cacheLife({ expire: 604_800, revalidate: 86_400, stale: 30 });',
    '  return renderSharedChild(child, digest, elements);',
    '}',
    '',
  ].join('\n');
}

/**
 * Whether any component of the build is shared: one judged so that another renders — never a root
 * alone, which the authority does not share. The cached component is written for one alone.
 */
export function sharesAny(app: Pick<AppInput, 'children' | 'components'>): boolean {
  for (const { sides } of app.components) {
    for (const id of sides.refs.components.values()) {
      if (app.children.get(id)?.shareable === true) {
        return true;
      }
    }
  }
  return false;
}

function sharedRegistration(shares: boolean, projected: boolean): string {
  if (!shares) return 'elements';
  return projected
    ? 'sharedElements$ ??= withSharedElements(elements, { sharedChild: SharedChild })'
    : '{ ...elements, sharedChild: SharedChild }';
}

// Delay the first read until the generated modules in a potentially cyclic import graph have loaded.
function sharedHelper(shares: boolean, projected: boolean): string[] {
  return shares && projected
    ? [
        `import { withSharedElements } from '${GENERATED_ELEMENTS}';`,
        '',
        'let sharedElements$: typeof elements | undefined;',
      ]
    : [];
}

/**
 * The cached component a shell renders through (`shell-outer.tsx`): Next.js keeps its rendering
 * (`'use cache'`) of the shell's view, the view's epoch, the generation, the capture and the build
 * alone — every visitor's, no session's — and a prerender's state keeps it beside the document,
 * which a resume renders it from as it was captured (`shell-root.ts`). The parts the shell left to
 * come pass through it, never part of its key, and so does what completes its frame in the
 * visitor's. It is kept as a shared child's is.
 */
function emitShellOuter(shares: boolean, projected: boolean): string {
  return [
    header(APPLICATION, 'components'),
    "import { cacheLife } from 'next/cache';",
    '',
    `import { renderShellOuter, type ShellOuterProps } from '${NEXT}';`,
    ELEMENTS_IMPORT,
    "import { update, view } from './server-functions';",
    ...(shares ? [`import { SharedChild } from './${SHARED_CHILD}';`] : []),
    ...sharedHelper(shares, projected),
    '',
    'export async function ShellOuter({ build, capture, completion, epoch, generation, holes, props, route, shell }: ShellOuterProps) {',
    "  'use cache';",
    '  cacheLife({ expire: 604_800, revalidate: 86_400, stale: 30 });',
    `  return renderShellOuter({ build, capture, epoch, generation, props, route, shell }, { completion, holes }, { elements: ${sharedRegistration(shares, projected)}, update, view });`,
    '}',
    '',
  ].join('\n');
}

/**
 * The fence of a user's kept views (`kept-fence.ts`, `emit-kept.ts`), of a build that keeps any
 * root in the deployment's cache: one function of the build's, which every kept root's entry
 * imports, so that a user has one entry of the cache across the roots. A module of its own, of no
 * `'use server'`: a Server Function's exports a browser may call, and this one is given a user's
 * id.
 */
function emitKeptFence(): string {
  return [
    header(APPLICATION, 'components'),
    "import { cacheLife, cacheTag } from 'next/cache';",
    '',
    `import { keptUserTag } from '${NEXT}';`,
    '',
    ...FENCE_FUNCTION,
  ].join('\n');
}

/** What the Server Functions of a build that keeps its roots import of `./next`, before the rest. */
const KEPT_FUNCTION_IMPORTS = 'expireKeptRoots, keptRootTag, keptSessionOf, requestSession, ';

/**
 * The Server Functions a page writes a field with, and has a root rendered again with for the
 * dynamic sites it shows (`server-functions.ts`): with the cached component of the shared children,
 * where any component of the build is shared (`shares`), the application's session source, where it
 * signs its users in itself (`sessions`) — and, of a build of `--prefetch-cache remote` (`kept`),
 * whatever roots it keeps, the one it expires its session's kept roots by, the route rendered again
 * in its answer (`expire`), and the one it has them forgotten by once a notice told it of a view of
 * its user's that changed (`forget`).
 */
function emitServerFunctions(
  shares: boolean,
  sessions: boolean,
  kept: boolean,
  projected: boolean,
): string {
  return [
    header(APPLICATION, 'components'),
    "'use server';",
    '',
    ...(kept ? ["import { refresh, updateTag } from 'next/cache';", ''] : []),
    `import { ${kept ? KEPT_FUNCTION_IMPORTS : ''}updateField, viewRoot, type ViewAnswer } from '${NEXT}';`,
    "import type { FieldReceipt, Result } from '@arkorlab/reactive-state/program';",
    ELEMENTS_IMPORT,
    ...(shares ? [`import { SharedChild } from './${SHARED_CHILD}';`] : []),
    ...sharedHelper(shares, projected),
    '',
    '/** A write to a field a page holds: the authority checks the binding it names, and runs it. */',
    'export async function update(input: unknown): Promise<Result<FieldReceipt>> {',
    sessions ? '  return updateField(input, elements.session);' : '  return updateField(input);',
    '}',
    '',
    '/** A root rendered again for what a page shows of it: the inputs of each dynamic site it shows. */',
    'export async function view(input: unknown): Promise<Result<ViewAnswer>> {',
    `  return viewRoot(input, ${sharedRegistration(shares, projected)});`,
    '}',
    '',
    ...(kept ? [...EXPIRE_FUNCTION, ...FORGET_FUNCTION] : []),
  ].join('\n');
}

export function emitLiveHostEntries(
  app: AppInput,
  outDir: string,
  {
    shares,
    keeps,
    shell,
  }: { readonly shares: boolean; readonly keeps: boolean; readonly shell: boolean },
  put: (file: string, text: string) => void,
): void {
  put(
    path.join(outDir, 'server-functions.ts'),
    emitServerFunctions(
      shares,
      app.host?.session !== undefined,
      app.host?.prefetchCache === 'remote',
      app.propertyConsumers !== undefined,
    ),
  );
  // The fence of a user's kept views, one function of the build's that every kept root's entry
  // imports, beside the Server Functions and none of them: none for a build that keeps no root.
  if (keeps) {
    put(path.join(outDir, `${KEPT_FENCE}.ts`), emitKeptFence());
  }
  // A `'use cache'` module, which Next.js builds with Cache Components on alone: none for a build of
  // no shared component, which builds as it did before shared children were.
  if (shares) {
    put(path.join(outDir, `${SHARED_CHILD}.tsx`), emitSharedChild());
  }
  // Another, of a shell: none for a build of no shell route.
  if (shell) {
    put(
      path.join(outDir, `${SHELL_OUTER}.tsx`),
      emitShellOuter(shares, app.propertyConsumers !== undefined),
    );
  }
}
