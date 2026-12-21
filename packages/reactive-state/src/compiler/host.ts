import path from 'node:path';

import { type AppInput, type CompiledComponent, emitStub, relativeSpecifier } from './emit-app.ts';
import { header } from './emit-authority.ts';
import {
  emitOperationPreparation,
  emitRequestSession,
  type HostOptions,
  type Named,
  namedOf,
  type PrefetchLife,
  prefetchCacheOf,
  prefetchOf,
  REQUEST_SESSION,
} from './emit-host.ts';
import { ReactiveCompileError } from './errors.ts';
import { blockedPreparationNames, type HostInput } from './host-input.ts';
import { operationOutputCheck } from './operation-output-paths.ts';
import { occupiedPaths } from './output-paths.ts';
import { canBindField } from './server-inputs.ts';
import { unusedName } from './splice.ts';

export { givenHost } from './host-input.ts';

/**
 * What the host's options (`HostOptions`) make of the compile beyond what each output writes of
 * them: the options read, each refused where it names nothing; which root a private cache keeps, and
 * which the deployment's; and the stubs that hand the application's session source on.
 */

/** The options only the authority reads, each of which a build that runs none is refused. */
const AUTHORITY_OPTIONS = [
  'database',
  'session',
  'sessionChange',
  'prepareOperation',
  'prefetch',
  'prefetchCache',
] as const;

/** The flag that gives `option` (`--prefetch-cache` of `prefetchCache`). */
function flagOf(option: string): string {
  const words = option.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
  return `--${words}`;
}

/**
 * Refuses the first of the authority's options `options` gives, of a build that runs no authority:
 * the database it follows, the sessions it signs in, the operations it prepares and the roots it
 * caches are its own, and the application's framework, which renders the components of such a build,
 * reads none of them.
 */
function refuseAuthorityOptions(
  options: HostInput & { readonly database?: string | undefined },
): void {
  for (const option of AUTHORITY_OPTIONS) {
    if (options[option] !== undefined) {
      const flag = flagOf(option);
      throw new ReactiveCompileError(
        `\`${flag}\` is an option of the authority's, and a build that runs no authority (\`--no-authority\`) has none to give it: the application's framework renders the components, and reads none of it. Leave it out, or build with the authority.`,
        { fileName: flag, position: { character: 0, line: 0 } },
      );
    }
  }
}

/**
 * What the host tells the compile beside the sources (`HostOptions`): the session source and the
 * prefetch's lifetime it names, each refused where it names none, and where the roots a prefetch
 * carries are kept, refused where they cannot be — and, of a build that runs no authority, none of
 * these, each refused where it is given.
 */
export function hostOf(
  options: HostInput & { readonly database?: string | undefined },
): HostOptions {
  if (options.authority === false) {
    refuseAuthorityOptions(options);
  }
  const session = namedBy(options.session, '--session', 'session source', '@/session#session');
  const sessionChange = namedBy(
    options.sessionChange,
    '--session-change',
    'session-change applier',
    '@/session#applySessionChange',
  );
  const prepareOperation = namedBy(
    options.prepareOperation,
    '--prepare-operation',
    'operation preparation',
    '@/session#prepareOperation',
  );
  if (prepareOperation !== undefined && session === undefined) {
    throw new ReactiveCompileError(
      "`--prepare-operation` requires the application's own session source (`--session`).",
      { fileName: '--prepare-operation', position: { character: 0, line: 0 } },
    );
  }
  const prefetch = options.prefetch === undefined ? undefined : prefetchOf(options.prefetch);
  const prefetchCache = prefetchCacheOf(options.prefetchCache, { prefetch, session });
  return {
    prefetch,
    prepareOperation,
    session,
    sessionChange,
    ...(prefetchCache !== undefined && { prefetchCache }),
    ...(options.share === false && { share: false }),
    ...(options.authority === false && { authority: false }),
  };
}

/** `written` as the module and export it names, or the refusal of option `flag`, which names `what`. */
function namedBy(
  written: string | undefined,
  flag: string,
  what: string,
  example: string,
): Named | undefined {
  const named = written === undefined ? undefined : namedOf(written);
  if (named === undefined && written !== undefined) {
    throw new ReactiveCompileError(
      `\`${written}\` names no ${what}: it is \`<specifier>#<export>\`, as \`${example}\`.`,
      { fileName: flag, position: { character: 0, line: 0 } },
    );
  }
  return named;
}

/**
 * The private cache a root's entry renders it inside, of the host's prefetch: none for the root of
 * a route every visitor shares — the request alone renders the root it caches.
 */
export function rootPrefetch(
  host: HostOptions | undefined,
  {
    route,
    sharedRoute,
  }: { readonly route?: string | undefined; readonly sharedRoute?: boolean | undefined },
): PrefetchLife | undefined {
  const shared = route !== undefined && sharedRoute !== false;
  return shared ? undefined : host?.prefetch;
}

/**
 * Whether `root` renders a persistent state — a field of the database, which a page writes through
 * `update` — of its own or of a component it renders, however deep, of `components`, by their ids.
 */
function holdsFields(
  root: CompiledComponent,
  components: ReadonlyMap<string, CompiledComponent>,
): boolean {
  const seen = new Set([root.component.id]);
  const pending = [root];
  let compiled = pending.pop();
  while (compiled !== undefined) {
    if (compiled.sides.evaluated.some((entry) => canBindField(entry))) {
      return true;
    }
    for (const id of compiled.sides.refs.components.values()) {
      const rendered = components.get(id);
      if (rendered !== undefined && !seen.has(id)) {
        seen.add(id);
        pending.push(rendered);
      }
    }
    compiled = pending.pop();
  }
  return false;
}

/**
 * Of a build whose roots the deployment's cache keeps (`--prefetch-cache remote`), whether it keeps
 * `root`'s render — of a root the private cache keeps for a prefetch (`life`): not that of a root
 * its route registers, which reads the request's headers, as nothing inside `'use cache: remote'`
 * may; nor that of a root of a persistent state (`holdsFields`), whose write through `update`
 * expires nothing — an expiry at once from a Server Function has the route rendered again in its
 * answer, at every keystroke — so that a reload would show the write undone: those stay private.
 * Nothing of another build.
 */
export function rootRemote(
  host: HostOptions | undefined,
  root: {
    readonly compiled: CompiledComponent;
    readonly life: PrefetchLife | undefined;
    readonly route: string | undefined;
  },
  components: ReadonlyMap<string, CompiledComponent>,
): { readonly kept: boolean } | undefined {
  if (host?.prefetchCache !== 'remote') {
    return undefined;
  }
  const { compiled, life, route } = root;
  return { kept: life !== undefined && route === undefined && !holdsFields(compiled, components) };
}

/**
 * Refuses a module of the application's that the compile would write where it writes the session
 * source's re-export (`<out>/request-session.ts`): a `'use server'` module's stub, or a hook
 * module's copy, of `<src>/request-session.ts`.
 */
function refuseOutputTaken(app: AppInput): void {
  const taken = [
    ...app.operations.map((operation) => ({ fileName: operation.fileName, id: operation.id })),
    ...app.hooks.map((hooks) => ({ fileName: hooks.fileName, id: hooks.id })),
  ].find((module) => module.id === REQUEST_SESSION);
  if (taken !== undefined) {
    throw new ReactiveCompileError(
      `The compile writes the session source's re-export as \`${REQUEST_SESSION}\`, where this module's would be written (\`--session\`, \`--session-change\`, \`--prepare-operation\`): name the module otherwise.`,
      { fileName: taken.fileName, position: { character: 0, line: 0 } },
    );
  }
}

/**
 * The stub of each `'use server'` module, handed the application's session source where it signs
 * its users in itself — and told whether the build keeps its roots in the deployment's cache, whose
 * session's an operation that succeeded expires — and that source's re-export beside the elements
 * (`<out>/request-session.ts`).
 */
export function emitStubs(
  app: AppInput,
  outDir: string,
  put: (file: string, text: string) => void,
  generated: Iterable<string>,
): void {
  const session = app.host?.session;
  const sessionChange = app.host?.sessionChange;
  const prepareOperation = app.host?.prepareOperation;
  const named =
    session !== undefined || sessionChange !== undefined || prepareOperation !== undefined;
  if (named) {
    refuseOutputTaken(app);
  }
  const checkOutput = operationOutputCheck(outDir);
  for (const operation of app.operations) {
    const stub = path.join(outDir, `${operation.id}.ts`);
    checkOutput(stub, operation.fileName);
    const from = relativeSpecifier(stub, path.join(outDir, REQUEST_SESSION));
    put(
      stub,
      emitStub(
        operation,
        stub,
        app.buildId,
        named
          ? {
              from,
              kept: app.host?.prefetchCache === 'remote',
              prepareOperation: prepareOperation !== undefined,
              session: session !== undefined,
              sessionChange: sessionChange !== undefined,
            }
          : undefined,
      ),
    );
  }
  if (!named) return;

  const banner = header("the application's components", 'components');
  let prepareFrom: string | undefined;
  if (prepareOperation !== undefined) {
    const blocked = blockedPreparationNames(outDir);
    // Earlier outputs reserve their import stems and the directories needed to write them.
    const planned = occupiedPaths(generated, outDir);
    const name = unusedName('operation-preparation', (stem) => {
      return (
        blocked.has(stem) ||
        ['', '.mjs', '.d.mts', '.mts'].some((extension) =>
          planned.has(path.join(outDir, stem + extension).toLowerCase()),
        )
      );
    });
    const runtime = `${name}.mjs`;
    const text = emitOperationPreparation(prepareOperation, banner);
    put(path.join(outDir, runtime), text);
    put(path.join(outDir, `${name}.d.mts`), text);
    prepareFrom = `./${runtime}`;
  }
  put(
    path.join(outDir, `${REQUEST_SESSION}.ts`),
    emitRequestSession({ session, sessionChange }, banner, prepareFrom),
  );
}
