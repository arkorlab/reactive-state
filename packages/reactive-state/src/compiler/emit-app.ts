import path from 'node:path';

import { PROTOCOL_VERSION } from '../program.ts';
import type { Component } from './analyze.ts';
import { DURABLE_OBJECT_CLASS, relativeSpecifier } from './authority-output.ts';
import type { ClientRegion } from './client-regions.ts';
import type { ClientExtraction, PrivateClient } from './client-subtree.ts';
import type { DirectClientInput } from './direct-state-inputs.ts';
import { header } from './emit-authority.ts';
import { type HostOptions, REQUEST_SESSION } from './emit-host.ts';
import { operationCallableType } from './emit-operation-types.ts';
import { registryExports, registryImports, routingManifest } from './emit-routes.ts';
import type { SiteInput } from './frames.ts';
import type { HookModule } from './hooks.ts';
import type { ChildJudgement, ComponentManifest, Manifest } from './manifest.ts';
import { NO_ROUTING } from './no-routing.ts';
import { keyOf, objectLiteral } from './object-literals.ts';
import { OPERATION_STUB_PROLOGUE } from './operation-output-paths.ts';
import type { OperationModule } from './operations.ts';
import {
  moduleRefs,
  type PropertyConsumers,
  writtenPropertyImports,
} from './property-consumers.ts';
import type { Routing } from './routes.ts';
import type { Ref, Sides } from './sides.ts';
import type { Site } from './sites.ts';
import { byCodeUnits, declarable, literal, specifierLiteral, unusedName } from './splice.ts';
import type { Writes } from './updaters.ts';

export { DURABLE_OBJECT_MODULE, relativeSpecifier } from './authority-output.ts';

/**
 * What a compile writes for the application as a whole, beside each component's programs: each
 * component's root entry, which a page reaches when it imports the component; the elements the host
 * renders the authority's tree with; the Server Functions a page writes a field with, and has a root
 * rendered again for the dynamic sites it shows with; a stub of each `'use server'` module; the
 * authority's registry of programs; the route a page follows its roots by; and the build's manifest.
 */

/** A component as the compile made it. */
export interface CompiledComponent {
  readonly component: Component;
  /** Preserve resolution of the original default client when a new public view replaces it. */
  readonly resolveClient?: boolean;
  /** The fields the host can give a directly registered client. */
  readonly directInput: DirectClientInput | undefined;
  readonly sides: Sides;
  /** The selected server view or a private child inside the original client. */
  readonly subtree: ClientExtraction | PrivateClient | undefined;
  readonly regions?: readonly ClientRegion[] | undefined;
  readonly writes: Writes;
  /** The updaters its program lists, by id, with the keys each writes. */
  readonly updaters: Writes['updaters'];
  readonly writable: readonly string[];
}

export interface AppInput {
  readonly components: readonly CompiledComponent[];
  readonly propertyConsumers?: PropertyConsumers | undefined;
  /** Each component's judgement as a shared child (`judgeChild`), by id. */
  readonly children: ReadonlyMap<string, ChildJudgement>;
  readonly hooks: readonly HookModule[];
  readonly operations: readonly OperationModule[];
  /**
   * The application's database: the module and the export the authority is given it by — none of
   * an application of no database module, which runs of no tables.
   */
  readonly database?: { readonly specifier: string; readonly name: string } | undefined;
  readonly buildId: string;
  /** What each module the components and the hooks import is to the compile, by specifier. */
  readonly classes: ReadonlyMap<string, string>;
  /** The routes the app directory registers, and its route middleware (`routes.ts`). */
  readonly routing?: Routing;
  /** What the host tells the compile beside the sources: the session source, the prefetch. */
  readonly host?: HostOptions | undefined;
}

export const NEXT = '@arkorlab/reactive-state/next';
export const GENERATED_ELEMENTS = `${NEXT}/generated-elements`;

const APPLICATION = "the application's components";

/** The specifier of an output of the file `id`, beside the module that imports it. */
function siblingSpecifier(id: string, suffix: string): string {
  return specifierLiteral(`./${id}${suffix}`);
}

/** A name for each key that no other key of the same kind takes: its segments joined by `$`. */
function localNames(keys: readonly string[], prefix: string): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  const taken = new Set<string>();
  for (const key of keys) {
    const segments = key.replaceAll('/', '$').replaceAll(/[^\w$]/gu, '_');
    const name = unusedName(`${prefix}$${segments}`, (each) => taken.has(each));
    taken.add(name);
    names.set(key, name);
  }
  return names;
}

/** An export's name as an import names it: as it is, or quoted where it is no identifier. */
function exportName(name: string): string {
  return /^[$A-Z_a-z][\w$]*$/u.test(name) ? name : literal(name);
}

/** An object literal of `keys`, each the value its local name holds, one to a line. */
function entriesOf(keys: readonly string[], names: ReadonlyMap<string, string>): string {
  if (keys.length === 0) {
    return '{}';
  }
  const lines = keys.map((key) => `    ${keyOf(key)}: ${names.get(key) ?? ''},`);
  return ['{', ...lines, '  }'].join('\n');
}

/** The import of the component a module ref names, under `local`. */
function moduleImport(ref: Ref, local: string): string {
  return ref.name === 'default'
    ? `import ${local} from ${specifierLiteral(ref.module)};`
    : `import { ${exportName(ref.name)} as ${local} } from ${specifierLiteral(ref.module)};`;
}

/** The import of an operation module's stubs, each under its local name. */
function stubImport(operation: OperationModule, names: ReadonlyMap<string, string>): string {
  const named = operation.exports.map((name) => {
    const local = names.get(`${operation.id}#${name}`) ?? '';
    return `${exportName(name)} as ${local}`;
  });
  return named.length === 0
    ? ''
    : `import { ${named.join(', ')} } from ${siblingSpecifier(operation.id, '')};`;
}

/** The generated client registrations after checking which optional outputs are available. */
export interface ClientRegistrations {
  readonly views: ReadonlySet<string>;
  readonly directInputs: ReadonlyMap<string, DirectClientInput>;
}

/** The import map the host renders the authority's tree with (`elements.ts`). */
export function emitElements(input: AppInput, registered?: ClientRegistrations): string {
  const modules = moduleRefs(input);
  const moduleKeys = [...modules.keys()].toSorted(byCodeUnits);
  const moduleNames = localNames(moduleKeys, 'module');
  const owners = input.components
    .filter(({ component }) => component.render !== undefined)
    .toSorted((left, right) => byCodeUnits(left.component.id, right.component.id));
  const clients = owners.map(({ component }) => component.id);
  const direct = (owner: CompiledComponent) =>
    registered === undefined ? owner.directInput : registered.directInputs.get(owner.component.id);
  const stateClients = owners
    .filter((owner) => direct(owner) === 'states')
    .map(({ component }) => component.id);
  const propsStateClients = owners
    .filter((owner) => direct(owner) === 'props-and-states')
    .map(({ component }) => component.id);
  const clientNames = localNames(clients, 'client');
  const directClients = [...stateClients, ...propsStateClients];
  const projected = Object.keys(input.propertyConsumers?.reads.clients ?? {}).toSorted(byCodeUnits);
  const checkedClients = projected.filter((id) => registered?.views.has(id) !== true);
  const exact = new Set(directClients);
  for (const id of checkedClients) exact.add(id);
  const explicit = [...exact];
  const stateNames = localNames(explicit, 'state');
  const expected = new Map(clientNames);
  for (const id of checkedClients) {
    // The same-build extensionless lookup can resolve to an application-supplied sibling.
    expected.set(id, stateNames.get(id) ?? '');
  }
  const actions = input.operations.flatMap((operation) =>
    operation.exports.map((name) => `${operation.id}#${name}`),
  );
  const actionNames = localNames(actions, 'action');
  const imports = [
    ...moduleKeys.flatMap((key) => {
      const ref = modules.get(key);
      return ref === undefined ? [] : [moduleImport(ref, moduleNames.get(key) ?? '')];
    }),
    ...clients.map((id) => {
      const from = siblingSpecifier(
        id,
        registered?.views.has(id) === true ? '.view.tsx' : '.client',
      );
      return `import ${clientNames.get(id) ?? ''} from ${from};`;
    }),
    // The ordinary import may resolve to a user-supplied sibling of the generated client.
    ...explicit.map(
      (id) => `import ${stateNames.get(id) ?? ''} from ${siblingSpecifier(id, '.client.tsx')};`,
    ),
    ...input.operations.map((operation) => stubImport(operation, actionNames)),
    ...(input.host?.session === undefined
      ? []
      : [`import { session as session$ } from './${REQUEST_SESSION}';`]),
  ].filter((line) => line !== '');
  return [
    header(APPLICATION, 'components'),
    `import type { Elements } from '${NEXT}';`,
    ...(input.propertyConsumers === undefined
      ? []
      : [`import { registerProjectedElements } from '${GENERATED_ELEMENTS}';`]),
    ...imports,
    '',
    'export const elements: Elements = {',
    `  build: ${literal(input.buildId)},`,
    `  modules: ${entriesOf(moduleKeys, moduleNames)},`,
    `  clients: ${entriesOf(clients, clientNames)},`,
    ...(stateClients.length > 0 ? [`  stateClients: ${entriesOf(stateClients, stateNames)},`] : []),
    ...(propsStateClients.length > 0
      ? [`  propsStateClients: ${entriesOf(propsStateClients, stateNames)},`]
      : []),
    `  actions: ${entriesOf(actions, actionNames)},`,
    ...(input.host?.session === undefined ? [] : ['  session: session$,']),
    '};',
    ...(input.propertyConsumers === undefined
      ? []
      : [
          '',
          `registerProjectedElements(elements, { clients: ${entriesOf(projected, expected)}, modules: ${entriesOf(Object.keys(input.propertyConsumers.reads.modules ?? {}).toSorted(byCodeUnits), moduleNames)} });`,
        ]),
    '',
  ].join('\n');
}

/** What a stub is handed of the host: where the re-exports are, and which of them there are. */
export interface StubHost {
  readonly from: string;
  readonly session: boolean;
  readonly sessionChange: boolean;
  readonly prepareOperation: boolean;
  /** Whether the build keeps its roots in the deployment's cache (`--prefetch-cache remote`). */
  readonly kept: boolean;
}

/**
 * The stub of a `'use server'` module (`<module id>.ts`, at `file`): each function, run by the
 * authority, typed as the module's own — its parameters, and what it answers — through an import of
 * its types alone, so that a page's `<form action={publish.bind(null, id)}>` is checked as the
 * original would be.
 */
export function emitStub(
  operation: OperationModule,
  file: string,
  buildId: string,
  host?: StubHost,
): string {
  const source = unusedName(
    'source',
    (name) => name === 'operate' || operation.exports.includes(name),
  );
  // The application's session source, where it signs in itself, under a name no export takes.
  const session = unusedName(
    'session$',
    (name) => name === source || operation.exports.includes(name),
  );
  const change = unusedName(
    'sessionChange$',
    (name) => name === source || name === session || operation.exports.includes(name),
  );
  const prepare = unusedName(
    'prepareOperation$',
    (name) =>
      name === source || name === session || name === change || operation.exports.includes(name),
  );
  const by =
    host === undefined
      ? literal(buildId)
      : `{ ${[
          `build: ${literal(buildId)}`,
          ...(host.session ? [`session: ${session}`] : []),
          ...(host.sessionChange ? [`sessionChange: ${change}`] : []),
          ...(host.prepareOperation ? [`prepareOperation: ${prepare}`] : []),
          ...(host.kept ? ['kept: true'] : []),
        ].join(', ')} }`;
  const mirrored = [...(operation.callables?.values() ?? [])].flatMap(
    (callable) => callable.written ?? [],
  );
  const result = unusedName('OperationResult$', (name) => {
    return (
      operation.exports.includes(name) ||
      mirrored.some((signature) => signature.head.includes(name) || signature.answer.includes(name))
    );
  });
  const needsOriginal = operation.exports.some(
    (name) => operation.callables?.get(name)?.written === undefined,
  );
  // An export no declaration can take the name of — a text, a reserved word — is declared under a name
  // of the stub's own, which no export and no other name the stub writes takes, and exported by a list.
  const locals = new Set<string>();
  const declaredAs = (name: string): string => {
    if (name === 'default' || declarable(name)) {
      return name;
    }
    const local = unusedName('operation$', (each) => {
      return (
        [change, 'operate', prepare, session, source].includes(each) ||
        operation.exports.includes(each) ||
        locals.has(each)
      );
    });
    locals.add(local);
    return local;
  };
  const functions = operation.exports.flatMap((name) => {
    const original = /^[$A-Z_a-z][\w$]*$/u.test(name)
      ? `typeof ${source}.${name}`
      : `(typeof ${source})[${literal(name)}]`;
    const callable = operation.callables?.get(name);
    if (callable !== undefined) {
      const call = `operate(${literal(operation.id)}, ${literal(name)}, args, ${by})`;
      return [
        '',
        `export const ${name} = (async (...args: unknown[]): Promise<unknown> => {`,
        `  return ${call};`,
        `}) as (${operationCallableType(original, callable, result)});`,
      ];
    }
    const answer = `Promise<Awaited<ReturnType<${original}>>>`;
    const signature = `(...args: Parameters<${original}>): ${answer}`;
    const declared = declaredAs(name);
    const keywords = declared === name ? 'export async function' : 'async function';
    const head =
      name === 'default'
        ? `export default async function operation${signature} {`
        : `${keywords} ${declared}${signature} {`;
    const call = `operate(${literal(operation.id)}, ${literal(name)}, args, ${by})`;
    return [
      '',
      head,
      `  return ${call} as ${answer};`,
      '}',
      ...(declared === name ? [] : [`export { ${declared} as ${exportName(name)} };`]),
    ];
  });
  return [
    header(operation.fileName, 'module'),
    OPERATION_STUB_PROLOGUE,
    ...(host?.session === true ? [`import { session as ${session} } from ${host.from};`] : []),
    ...(host?.sessionChange === true
      ? [`import { sessionChange as ${change} } from ${host.from};`]
      : []),
    ...(host?.prepareOperation === true
      ? [`import { prepareOperation as ${prepare} } from ${host.from};`]
      : []),
    ...(needsOriginal ? [`import type * as ${source} from ${operation.specifierFrom(file)};`] : []),
    ...(mirrored.length === 0 ? [] : ['', `type ${result}<Value> = Promise<Awaited<Value>>;`]),
    ...functions,
    '',
  ].join('\n');
}

/**
 * The registry's import of the application's database and its export of it: none of an
 * application of no database module.
 */
function databaseLines(database: AppInput['database']): {
  readonly imported: readonly string[];
  readonly exported: readonly string[];
} {
  if (database === undefined) {
    return { exported: [], imported: [] };
  }
  const from = specifierLiteral(database.specifier);
  return {
    exported: ['export const database = database$;'],
    imported: [
      database.name === 'default'
        ? `import database$ from ${from};`
        : `import { ${database.name} as database$ } from ${from};`,
    ],
  };
}

function propertyLiteral(reads: PropertyConsumers['reads']): string {
  const groups: string[] = [];
  for (const name of ['clients', 'modules'] as const) {
    const consumers = reads[name];
    if (consumers !== undefined) {
      const fields = objectLiteral(consumers, (props) =>
        objectLiteral(props, (paths) => JSON.stringify(paths)),
      );
      groups.push(`${name}: ${fields}`);
    }
  }
  return `{ ${groups.join(', ')} }`;
}

/**
 * The authority's registry (`authority.mts`, at `file`): every program, every operation module, the
 * database, where the application has one.
 */
export function emitRegistry(input: AppInput, file: string): string {
  const programs = input.components.map(({ component }) => component.id).toSorted(byCodeUnits);
  const programNames = localNames(programs, 'program');
  const operationNames = localNames(
    input.operations.map((operation) => operation.id),
    'operations',
  );
  const database = databaseLines(input.database);
  const operations = input.operations.map(
    (operation) => `${keyOf(operation.id)}: ${operationNames.get(operation.id) ?? ''}`,
  );
  const registered = programs.map((id) => programNames.get(id) ?? '');
  const plan = input.propertyConsumers;
  if (plan !== undefined) {
    // Hosts commonly pass only the existing programs array to the authority constructor.
    registered[0] = `{ ...${registered[0]}, propertyReads: ${propertyLiteral(plan.reads)} as const }`;
  }
  return [
    header(APPLICATION, 'components'),
    ...programs.map(
      (id) =>
        `import * as ${programNames.get(id) ?? ''} from ${siblingSpecifier(id, '.authority.mts')};`,
    ),
    ...input.operations.map((operation) => {
      const namespace = operationNames.get(operation.id) ?? '';
      return `import * as ${namespace} from ${operation.specifierFrom(file)};`;
    }),
    ...database.imported,
    ...registryImports(input.routing ?? NO_ROUTING),
    '',
    `export const buildId = ${literal(input.buildId)};`,
    `export const programs = [${registered.join(', ')}];`,
    operations.length === 0
      ? 'export const operations = {};'
      : `export const operations = { ${operations.join(', ')} };`,
    ...database.exported,
    ...(input.host?.session === undefined ? [] : ["export const sessions = 'asserted';"]),
    ...registryExports(input.routing ?? NO_ROUTING),
    '',
  ].join('\n');
}

/**
 * The authority's Durable Object of the application (`durable-object.mjs`), for a host that
 * registers the compile's own: the class `ReactiveAuthority`, of its registry alone, as the
 * application's database opens its own D1 (`reactiveDb`). JavaScript, which the application's
 * TypeScript reads not, as it knows no `cloudflare:workers`.
 */
export function emitDurableObject(): string {
  return [
    header(APPLICATION, 'components'),
    "import { authorityObject } from '@arkorlab/reactive-state/cloudflare';",
    '',
    "import * as application from './authority.mts';",
    '',
    `export const ${DURABLE_OBJECT_CLASS} = authorityObject(application);`,
    '',
  ].join('\n');
}

/**
 * The route a page follows its roots by and signs in with, and a route middleware's route is
 * delivered at (`<app>/api/reactive-state/[...path]/route.ts`, at `file`): handed the host's
 * registry of the routes and their envelopes (`<out>/routes.ts`), and a handler for each method a
 * route handler may be asked with, as a delivered route is asked with any of them.
 */
export function emitRoute(file: string, outDir: string, sessions = false): string {
  const session = relativeSpecifier(file, path.join(outDir, REQUEST_SESSION));
  return [
    header(APPLICATION, 'components'),
    `import { routeHandlers } from '${NEXT}/route';`,
    '',
    `import { envelopes, routes } from ${relativeSpecifier(file, path.join(outDir, 'routes'))};`,
    ...(sessions ? [`import { session } from ${session};`] : []),
    '',
    sessions
      ? 'export const { DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT } = routeHandlers({ envelopes, routes, session });'
      : 'export const { DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT } = routeHandlers({ envelopes, routes });',
    '',
  ].join('\n');
}

/** What not to read more into a build than it is, said in every manifest. */
const LIMITATIONS: readonly string[] = [
  // A library's own files are no part of the build's id: the deployment versions them.
  'packages-outside-build-id',
  // A state a hook declares with a parameter as it is is evaluated by the authority at every call:
  // a field of the database where the parameter is typed `FieldRef<T>`, a value of the page's — a
  // local state, whose setter is React's — where it is typed as the value itself.
  'hook-state-parameters-from-the-server',
  // A reactive component the browser's JSX renders is hoisted into a slot, rendered at a dynamic
  // site of the local states it reads — once, or for each item of a keyed `.map()` — or refused.
  'reactive-children-in-slots-or-sites',
  // What a page sends a site is checked for the kind of JSON each state started as — a list's items
  // for their keys, and as JSON — not its type.
  'site-inputs-checked-by-json-kind',
];

/** The keys of the states a site reads. */
function keysOf(states: readonly SiteInput[]): string[] {
  return states.map((input) => input.key);
}

/** A site, as the manifest says it: the states the page sends for it, and those its guard reads. */
function siteEntry(site: Site): readonly [string, ComponentManifest['sites'][string]] {
  return [
    site.name,
    {
      guard: keysOf(site.guarded),
      inputs: keysOf(site.sent),
      ...(site.list !== undefined && { list: true }),
    },
  ];
}

function componentManifest(
  compiled: CompiledComponent,
  judged: ChildJudgement | undefined,
): ComponentManifest {
  const { component, sides, updaters, writable } = compiled;
  return {
    client: component.render !== undefined,
    name: component.name,
    nodes: component.props.filter((prop) => prop.node).map((prop) => prop.name),
    renders: [...new Set(sides.refs.components.values())].toSorted(byCodeUnits),
    shareable: judged?.shareable === true,
    sites: Object.fromEntries(sides.sites.map((site) => siteEntry(site))),
    slots: sides.slots.map((slot) => slot.name),
    source: `${component.id}.reactive.tsx`,
    states: sides.evaluated.map((state) => state.key),
    ...(judged?.shareable === false && { unshared: judged.reason }),
    updaters: Object.fromEntries(
      [...updaters].map(([id, { keys, site }]) => [id, { keys: [...keys], kind: site.kind }]),
    ),
    writable,
  };
}

function hookEntry(module: HookModule): readonly [string, Manifest['hooks'][string]] {
  return [module.id, { hooks: [...module.hooks.keys()], source: module.fileName }];
}

function operationEntry(
  operation: OperationModule,
): readonly [string, Manifest['operations'][string]] {
  return [operation.id, { exports: operation.exports, source: operation.fileName }];
}

export function manifestOf(
  input: AppInput,
  outDir: string,
  outputs: ReadonlyMap<string, string>,
): Manifest {
  const components = input.components
    .map((compiled) => {
      const { id } = compiled.component;
      return [id, componentManifest(compiled, input.children.get(id))] as const;
    })
    .toSorted(([a], [b]) => byCodeUnits(a, b));
  const elements = input.components.flatMap(({ sides }) =>
    [...sides.refs.modules.values()].map((ref) => `${ref.module}#${ref.name}`),
  );
  return {
    buildId: input.buildId,
    components: Object.fromEntries(components),
    ...(input.database !== undefined && {
      database: `${input.database.specifier}#${input.database.name}`,
    }),
    elements: [...new Set(elements)].toSorted(byCodeUnits),
    hooks: Object.fromEntries(input.hooks.map((module) => hookEntry(module))),
    limitations: LIMITATIONS,
    middleware: routingManifest(input.routing ?? NO_ROUTING).middleware,
    modules: Object.fromEntries([...input.classes].toSorted(([a], [b]) => byCodeUnits(a, b))),
    operations: Object.fromEntries(input.operations.map((operation) => operationEntry(operation))),
    protocol: PROTOCOL_VERSION,
    ...(input.propertyConsumers !== undefined && {
      propertyImports: writtenPropertyImports(input.propertyConsumers, outDir, outputs),
    }),
    routes: routingManifest(input.routing ?? NO_ROUTING).routes,
  };
}
