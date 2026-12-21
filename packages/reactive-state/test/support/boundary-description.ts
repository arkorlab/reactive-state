import path from 'node:path';

import {
  type CallExpression,
  type ImportDeclaration,
  isCallExpression,
  isExpressionStatement,
  isIdentifier,
  isImportDeclaration,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isVariableStatement,
  type Node,
  type ObjectLiteralExpression,
  type SourceFile,
  type Statement,
} from 'typescript/ast';
import type { API } from 'typescript/sync';

import { byCodeUnits } from '../../src/compiler/splice.ts';
import { type ReadClient, readClient } from './boundary-client.ts';
import { distinct, nameOf, nodesUnder, parsedOutput, unknownConstruct } from './boundary-syntax.ts';
import type { ReadUnit } from './boundary-unit.ts';
import { readView } from './boundary-view.ts';

/**
 * What a component's client boundary is, read of the texts a compile wrote of it — its registration
 * in `elements.ts`, the part its program answers (`<id>.authority.mts`), its server view
 * (`<id>.view.tsx`) and its client module (`<id>.client.tsx`) — rather than of the plan the compile
 * made, which emission decides more of: what React is handed. It names no planner's shape, so two
 * compiles that draw a boundary alike describe it alike (`boundary-metrics.ts`).
 */

/** What the view or the host hands a client. */
export interface Given {
  /** The part's props, each by name, or `'all'` where the whole map is handed. */
  readonly props: 'all' | readonly string[];
  readonly states: boolean;
  readonly slots: boolean;
}

/** What the part the component's program answers carries, by key: what may cross. */
export interface PartContents {
  readonly props: readonly string[];
  readonly states: readonly string[];
  readonly slots: readonly string[];
  readonly sites: readonly string[];
}

/** What a server view renders itself, and each client it renders. */
export interface ViewDescription {
  /** The tags of its own elements, as written. */
  readonly elements: readonly string[];
  /** The props it shows itself, as text. */
  readonly props: readonly string[];
  readonly slots: readonly string[];
  readonly clients: readonly { readonly unit: string; readonly given: Given }[];
}

/** A function component of the client module. */
export interface ClientUnit {
  readonly name: string;
  readonly exported: 'default' | 'named' | undefined;
  /**
   * What it is handed: of an exported unit, what the view or the host hands it (`props`, `prop:k`,
   * `states`, `slots`); of another, what its parameter takes (`states`, `input:k`, `value:k`,
   * `element`, `render`).
   */
  readonly receives: readonly string[];
  /** The states of its part whose change renders it again: of `stateOf`, and of `localOf`. */
  readonly subscribes: readonly string[];
  /** The states it resolves of its part and hands on without subscribing. */
  readonly resolves: readonly string[];
  /**
   * The states of the framework it declares that the browser alone holds, none of its part's —
   * `useReactiveState` of a value — each by the binding the output declares it by.
   */
  readonly locals: readonly string[];
  /**
   * The states of React's own it declares — `useState` or `useReducer`, by whatever name the module
   * imports it, the compile's `useNativeLocalState` among them — each by its binding.
   */
  readonly natives: readonly string[];
  /** The props of the component it reads. */
  readonly props: readonly string[];
  /** The elements the component wrote that it renders, by tag, as written. */
  readonly elements: readonly string[];
  readonly slots: readonly string[];
  readonly sites: readonly string[];
  /** The units it renders. */
  readonly renders: readonly string[];
}

/** What a component's boundary is, read of what the compile wrote of it. */
export interface BoundaryDescription {
  readonly component: string;
  /** What the host renders its client part through: the view the compile wrote, or the client itself. */
  readonly entry: 'client' | 'view';
  /** The narrower input the build registers the client with; none of one handed its part. */
  readonly direct: 'props-and-states' | 'states' | undefined;
  /** What the host hands the client, of an entry of the client itself; none of a view. */
  readonly host: Given | undefined;
  readonly part: PartContents;
  /** What the server view renders itself; none of a component of no view. */
  readonly view: ViewDescription | undefined;
  /** Each function component of the client module. */
  readonly units: readonly ClientUnit[];
}

/** What a compile wrote, by path, and the directory it wrote into. */
export interface WrittenOutputs {
  readonly outputs: ReadonlyMap<string, string>;
  readonly outDir: string;
}

/** The maps of `elements.ts` that name a component's client. */
const CLIENT_MAPS = new Set(['clients', 'propsStateClients', 'stateClients']);

/** The entries of `elements.ts` that name no component's client. */
const OTHER_ENTRIES = new Set(['actions', 'build', 'modules', 'session']);

/** The maps of a part, by key. */
const PART_MAPS = new Set(['props', 'sites', 'slots', 'states']);

/** What the host hands a client it renders itself, of the input it is registered with. */
function hostGiven(direct: BoundaryDescription['direct']): Given {
  if (direct === 'states') return { props: [], slots: false, states: true };
  return { props: 'all', slots: direct === undefined, states: true };
}

/** What a unit handed `given` receives, as `ClientUnit['receives']` spells it. */
export function receivesOf(given: Given): readonly string[] {
  const props = given.props === 'all' ? ['props'] : given.props.map((prop) => `prop:${prop}`);
  const maps = [given.states ? 'states' : '', given.slots ? 'slots' : ''].filter(Boolean);
  return [...props, ...maps].toSorted(byCodeUnits);
}

/** The keys of `object`, an object literal of names and strings. */
function keysOf(object: ObjectLiteralExpression, file: string): readonly string[] {
  const keys: string[] = [];
  for (const property of object.properties) {
    const key =
      isShorthandPropertyAssignment(property) || isPropertyAssignment(property)
        ? nameOf(property.name)
        : undefined;
    keys.push(key ?? unknownConstruct(file, property, 'an entry'));
  }
  return keys;
}

/** The object `elements.ts` exports its registrations in, of `statement`; none of another. */
function elementsObject(statement: Statement): ObjectLiteralExpression | undefined {
  if (!isVariableStatement(statement)) return undefined;
  const [declaration, ...more] = statement.declarationList.declarations;
  const initializer = declaration?.initializer;
  return declaration !== undefined &&
    initializer !== undefined &&
    more.length === 0 &&
    nameOf(declaration.name) === 'elements' &&
    isObjectLiteralExpression(initializer)
    ? initializer
    : undefined;
}

/** Each map of clients `entries` holds, by its name, read into `maps`. */
function clientMaps(
  entries: ObjectLiteralExpression,
  file: string,
  maps: Map<string, ReadonlyMap<string, string>>,
): void {
  for (const property of entries.properties) {
    if (!isPropertyAssignment(property)) {
      unknownConstruct(file, property, 'an entry of the registrations');
    }
    const name = nameOf(property.name) ?? '';
    const { initializer } = property;
    if (CLIENT_MAPS.has(name) && isObjectLiteralExpression(initializer)) {
      maps.set(name, clientsOf(initializer, file));
    } else if (!OTHER_ENTRIES.has(name)) {
      unknownConstruct(file, property, 'an entry of the registrations');
    }
  }
}

/**
 * Whether `statement` checks the registrations against the clients whose props the build selects
 * of what each reads (`registerProjectedElements(elements, { … })`): a selection of the whole
 * build's, of each client's code and not of its boundary, which hands no client another input.
 */
function checksSelection(statement: Statement): boolean {
  if (!isExpressionStatement(statement) || !isCallExpression(statement.expression)) return false;
  const { arguments: checked, expression } = statement.expression;
  const [registry] = checked;
  return (
    isIdentifier(expression) &&
    expression.text === 'registerProjectedElements' &&
    registry !== undefined &&
    isIdentifier(registry) &&
    registry.text === 'elements'
  );
}

/** Each client's registration, by the map it is in and the component's id: its local name. */
function registrations(file: string, sourceFile: SourceFile) {
  const imports = new Map<string, string>();
  const maps = new Map<string, ReadonlyMap<string, string>>();
  for (const statement of sourceFile.statements) {
    if (isImportDeclaration(statement)) {
      defaultImport(statement, imports);
      continue;
    }
    if (checksSelection(statement)) continue;
    const entries = elementsObject(statement);
    if (entries === undefined) {
      unknownConstruct(file, statement, 'a statement of the registrations');
    }
    clientMaps(entries, file, maps);
  }
  return { imports, maps };
}

/** Each component's id in a map of clients, with the local name of its client. */
function clientsOf(object: ObjectLiteralExpression, file: string): ReadonlyMap<string, string> {
  const clients = new Map<string, string>();
  for (const property of object.properties) {
    if (!isPropertyAssignment(property) || !isIdentifier(property.initializer)) {
      return unknownConstruct(file, property, 'a registration');
    }
    const id = nameOf(property.name);
    if (id === undefined) return unknownConstruct(file, property, 'a registration');
    clients.set(id, property.initializer.text);
  }
  return clients;
}

/** The default import `statement` makes, by its local name, with what it imports. */
function defaultImport(statement: ImportDeclaration, imports: Map<string, string>): void {
  const name = statement.importClause?.name;
  const specifier = nameOf(statement.moduleSpecifier);
  if (name !== undefined && specifier !== undefined) imports.set(name.text, specifier);
}

/** How `component` is registered in `elements.ts`: through its view or itself, and its input. */
function registrationOf(file: string, sourceFile: SourceFile, component: string) {
  const { imports, maps } = registrations(file, sourceFile);
  const local = maps.get('clients')?.get(component);
  const specifier = local === undefined ? undefined : imports.get(local);
  let entry: BoundaryDescription['entry'] | undefined;
  if (specifier === `./${component}.view.tsx`) entry = 'view';
  if (specifier === `./${component}.client`) entry = 'client';
  if (entry === undefined) throw new Error(`${file}: registers no client of ${component}.`);
  let direct: BoundaryDescription['direct'];
  if (maps.get('stateClients')?.has(component) === true) direct = 'states';
  if (maps.get('propsStateClients')?.has(component) === true) direct = 'props-and-states';
  return { direct, entry };
}

/** Whether `node` is the call the program answers its client part by: `$.client({ … })`. */
function isClientPart(node: Node): node is CallExpression {
  return (
    isCallExpression(node) &&
    isPropertyAccessExpression(node.expression) &&
    isIdentifier(node.expression.expression) &&
    node.expression.expression.text === '$' &&
    node.expression.name.text === 'client'
  );
}

/** What the one client part the program at `file` answers carries. */
function partOf(file: string, sourceFile: SourceFile): PartContents {
  const calls = nodesUnder(sourceFile).filter((node) => isClientPart(node));
  const [call, ...more] = calls;
  const [argument] = call?.arguments ?? [];
  if (argument === undefined || more.length > 0 || !isObjectLiteralExpression(argument)) {
    throw new Error(
      `${file}: answers ${String(calls.length)} client parts, of an object each, not one.`,
    );
  }
  const maps = new Map<string, readonly string[]>();
  for (const property of argument.properties) {
    if (!isPropertyAssignment(property) || !isObjectLiteralExpression(property.initializer)) {
      return unknownConstruct(file, property, 'a member of a client part');
    }
    const name = nameOf(property.name);
    if (name === undefined || !PART_MAPS.has(name)) {
      return unknownConstruct(file, property, 'a member of a client part');
    }
    maps.set(name, keysOf(property.initializer, file));
  }
  return {
    props: maps.get('props') ?? [],
    sites: maps.get('sites') ?? [],
    slots: maps.get('slots') ?? [],
    states: maps.get('states') ?? [],
  };
}

/** What is handed to each unit the view or the host renders, by the unit's name. */
function handedUnits(
  component: string,
  client: ReadClient,
  rendered: readonly {
    readonly exported: string;
    readonly given: Given;
    readonly attributes: ReadonlyMap<string, string>;
  }[],
) {
  const handed = new Map<string, (typeof rendered)[number]>();
  for (const each of rendered) {
    const unit = client.exports.get(each.exported);
    if (unit === undefined || handed.has(unit)) {
      throw new Error(`${component}: the client exports no unit ${each.exported} rendered once.`);
    }
    handed.set(unit, each);
  }
  return handed;
}

/** `unit` as the description holds it: what an exported one receives is what it is handed. */
function completed(
  component: string,
  unit: ReadUnit & { readonly exported: ClientUnit['exported'] },
  handed: { readonly given: Given; readonly attributes: ReadonlyMap<string, string> } | undefined,
): ClientUnit {
  const { exported, keys, takes, ...done } = unit;
  if (exported === undefined) {
    if (handed !== undefined || keys.length > 0) {
      throw new Error(
        `${component}: the unit ${unit.name} is handed props, though it is no export.`,
      );
    }
    return { ...done, exported, receives: takes.toSorted(byCodeUnits) };
  }
  const { attributes, given } = handed ?? {};
  if (given === undefined || keys.some((key) => attributes?.has(key) !== true)) {
    throw new Error(`${component}: nothing hands the exported unit ${unit.name} what it takes.`);
  }
  const named = given.props === 'all' ? [] : given.props;
  return {
    ...done,
    exported,
    props: distinct([...unit.props, ...named]),
    receives: receivesOf(given),
  };
}

/** The text the compile wrote at `file`, a path in its output directory. */
function textAt(written: WrittenOutputs, file: string): readonly [string, string] {
  const at = path.join(written.outDir, file);
  const text = written.outputs.get(at);
  if (text === undefined) throw new Error(`The compile wrote no ${file}.`);
  return [at, text];
}

/** What the boundary of `component`, a component's id, is, of what the compile wrote. */
export function describeBoundary(
  api: API,
  written: WrittenOutputs,
  component: string,
): BoundaryDescription {
  const [elementsFile, elementsText] = textAt(written, 'elements.ts');
  const { direct, entry } = parsedOutput(api, elementsFile, elementsText, (sourceFile) =>
    registrationOf(elementsFile, sourceFile, component),
  );
  const [program, programText] = textAt(written, `${component}.authority.mts`);
  const part = parsedOutput(api, program, programText, (sourceFile) => partOf(program, sourceFile));
  const client = readClient(api, ...textAt(written, `${component}.client.tsx`));
  const viewFile = path.join(written.outDir, `${component}.view.tsx`);
  const viewText = written.outputs.get(viewFile);
  if ((viewText !== undefined) !== (entry === 'view')) {
    throw new Error(`${component}: its registration and its outputs disagree on its view.`);
  }
  const view = viewText === undefined ? undefined : readView(api, viewFile, viewText, part.props);
  const host = view === undefined ? hostGiven(direct) : undefined;
  const rendered =
    host === undefined
      ? (view?.clients ?? [])
      : [{ attributes: new Map<string, string>(), exported: 'default', given: host }];
  const handed = handedUnits(component, client, rendered);
  return {
    component,
    direct,
    entry,
    host,
    part,
    units: client.units.map((unit) => completed(component, unit, handed.get(unit.name))),
    view: view && {
      clients: view.clients.map(({ exported, given }) => {
        const unit = client.exports.get(exported) ?? '';
        return { given, unit };
      }),
      elements: view.elements,
      props: view.props,
      slots: view.slots,
    },
  };
}
