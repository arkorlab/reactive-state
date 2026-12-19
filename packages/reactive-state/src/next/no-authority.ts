import * as React from 'react';
import { type ComponentType, createElement, type ReactNode } from 'react';

import {
  type ClientDescriptor,
  type ClientPart,
  isFieldRef,
  type Json,
  type PropertyPaths,
  type StateInputs,
  type StateSource,
} from '../program.ts';
import { type ElementReads, selectedElements } from '../runtime/element-selection.ts';
import { type JsonBudget, toJson, toJsonRecord } from '../runtime/json.ts';
import { type Branch, branchOf, picked, withFields } from '../runtime/property-selection.ts';
import { verifiedPropertyBuild } from './property-build.ts';

/**
 * What a component's root renders with, of a build that runs no authority (`authority: false`):
 * the application's framework renders the root as a Server Component — Next.js, or another of React
 * Server Components; its server part as the application wrote it, its JSX React's own — and the root hands the client part its server part answers to the Client
 * Component the compile wrote, as the authority's root hands what the authority rendered of it. The
 * part is what the authority would have made of it: the props the browser reads and each state's
 * value, copied as JSON carries them (`toJson`), each object's keys in order of their names as the
 * authority hands them (`frozenJson`) — a state that would bind a field of the database is refused,
 * as no authority binds one — and the slots, which React renders where they stand. The copy runs as
 * each request renders, before any byte of the part is sent: it is put in order where it stands
 * (`inOrder`), with no text of it written and parsed again.
 *
 * Imported by the roots the compile writes alone, as `./no-authority` — and as
 * `./next/no-authority`, of the roots an earlier build wrote; no application's code imports it. It
 * loads no package but React, which a bundler of any framework takes as it is.
 *
 * Where the compile proved what a Client Component reads of its props, the root says so
 * (`RootReads`), and each prop is kept to the paths read — of the property projection, which the
 * authority's build makes — but only where the framework's build says it checked that its bundle
 * resolves what the compile read as the compile did (`verifiedPropertyBuild`): elsewhere, a root
 * hands its props whole, as before. The props of the component's client part are kept so once they
 * are copied, so that a value the copy refuses is refused either way; and the props of each
 * Client Component the server part answers, in the tree it answers (`selectedElements`). Of a React
 * that can taint a reference, none is kept: React refuses a tainted object by its identity, which a
 * copy has none of (`TAINTABLE`). The copy of the part's props and of its states has none either, so
 * Next.js's `experimental.taint` is refused of an application that runs no authority
 * (`requireNoTaint`, of `./config.ts`, which the adapter and `withReactiveState` call).
 */

/** What a root's Client Components read of their props, which the compile proved of its build. */
export interface RootReads {
  /** The build whose compile proved them, which the framework's build checked or not. */
  readonly build: string;
  /** What the component's own Client Component, or its view, reads of each prop of its part. */
  readonly props?: PropertyPaths | undefined;
  /** What each Client Component the server part renders reads of its props, by the component. */
  readonly elements?: readonly (readonly [unknown, PropertyPaths])[] | undefined;
}

/** What a root's reads are, read once of each root. */
interface ReadBranches {
  readonly props: ReadonlyMap<string, Branch> | undefined;
  readonly elements: ElementReads | undefined;
}

/** The branches of each root's reads. */
const BRANCHES = new WeakMap<RootReads, ReadBranches>();

/** The branch of each prop of `paths`. */
function branchesOf(paths: PropertyPaths): ReadonlyMap<string, Branch> {
  return new Map(Object.entries(paths).map(([name, each]) => [name, branchOf(each)]));
}

/**
 * Whether the React the root renders with can taint a reference (`experimental_taintObjectReference`,
 * of its experimental build, which Next.js takes of `experimental.taint`): React refuses to hand a
 * Client Component an object tainted so by the object's identity, and a copy kept to the paths read
 * is another object, which it would hand — the fields read, of what was to be handed none. Which
 * objects are tainted, React alone holds; so of such a React, no prop is kept to its paths.
 */
const TAINTABLE = typeof Reflect.get(React, 'experimental_taintObjectReference') === 'function';

/**
 * The branches of `reads`, where the framework's build checked them and React taints no reference
 * a copy would lose (`TAINTABLE`); none elsewhere.
 */
function verifiedBranches(reads: RootReads | undefined): ReadBranches | undefined {
  if (TAINTABLE || reads === undefined || !verifiedPropertyBuild(reads.build)) return undefined;
  let branches = BRANCHES.get(reads);
  if (branches === undefined) {
    const { elements, props } = reads;
    branches = {
      elements:
        elements === undefined
          ? undefined
          : new Map(elements.map(([component, paths]) => [component, branchesOf(paths)])),
      props: props === undefined ? undefined : branchesOf(props),
    };
    BRANCHES.set(reads, branches);
  }
  return branches;
}

/** Each part `clientPart` made, which `renderPart` tells from a node the server part answered. */
const MADE = new WeakSet();

/** What a copy is held to: no bound, as nothing here is carried to the authority. */
function unbounded(): JsonBudget {
  return { remaining: Infinity, values: undefined };
}

/** Whether name `a` comes before name `b` in the order `canonicalJson` writes keys in: of code units. */
function byName(a: string, b: string): number {
  return a < b ? -1 : Number(a > b);
}

/**
 * `copied`, a copy `toJson` just made that nothing else holds, each object's keys in order of their
 * names: as the authority hands a component's props and what its states start from (`frozenJson`),
 * and as the browser compares what a render of the route hands a state it follows (`follows`), which
 * a change of their order alone changes nothing of. Its lists are put in order where they stand, and
 * its objects made anew, as an object's keys stay in the order they were made in.
 */
// eslint-disable-next-line sonarjs/function-return-type -- a JSON value of each kind, as the copy holds it.
function inOrder(copied: Json): Json {
  if (typeof copied !== 'object' || copied === null) {
    return copied;
  }
  if (Array.isArray(copied)) {
    // The copy's own list, which nothing else holds: its items are put in order where they stand.
    const list = copied as Json[];
    for (let index = 0; index < list.length; index += 1) {
      list[index] = inOrder(list[index] as Json);
    }
    return list;
  }
  const record = copied as Readonly<Record<string, Json>>;
  const ordered: Record<string, Json> = {};
  for (const key of Object.keys(record).toSorted(byName)) {
    const item = inOrder(record[key] as Json);
    if (key === '__proto__') {
      // Defined, not assigned: `__proto__` is a key like any other, never the copy's prototype.
      Object.defineProperty(ordered, key, {
        configurable: true,
        enumerable: true,
        value: item,
        writable: true,
      });
    } else {
      ordered[key] = item;
    }
  }
  return ordered;
}

/**
 * The client part a component's server part answers: its props, what each of its states starts
 * from, and its slots. A part of no dynamic sites, which no build of no authority has.
 */
export function clientPart<S extends StateInputs>(part: {
  readonly props: Readonly<Record<string, Json>>;
  readonly states: S;
  readonly slots: Readonly<Record<string, unknown>>;
}): ClientDescriptor<S> {
  const made: ClientDescriptor<S> = {
    kind: 'client-part',
    props: part.props,
    sites: {},
    slots: part.slots,
    states: part.states,
  };
  MADE.add(made);
  return made;
}

/** What each state of `component` starts from, by its key: its value, as JSON carries it. */
function statesOf(
  component: string,
  states: Readonly<Record<string, unknown>>,
): Readonly<Record<string, StateSource>> {
  const sources: Record<string, StateSource> = {};
  for (const [key, state] of Object.entries(states)) {
    const where = `The state \`${key}\` of ${component}`;
    if (isFieldRef(state)) {
      throw new TypeError(
        `${where} starts from a field of the database, which only the authority binds: a build that runs no authority (\`authority: false\`) starts a state of a value alone.`,
      );
    }
    const value = inOrder(toJson(state, where, unbounded()));
    Object.defineProperty(sources, key, { enumerable: true, value: { value } });
  }
  return sources;
}

/** `copied`, a copy of a part's props, each prop of `branches` kept to the paths it is read by. */
function selectedProps(
  copied: Readonly<Record<string, Json>>,
  branches: ReadonlyMap<string, Branch> | undefined,
): Readonly<Record<string, Json>> {
  if (branches === undefined) return copied;
  return withFields(copied, (value, name) => {
    const branch = branches.get(name);
    return branch === undefined ? value : picked(value, branch);
  });
}

/** `Client` of the part `descriptor` is, as `component` makes it of what it answered. */
function placed<S extends StateInputs>(
  Client: ComponentType<{ readonly part: ClientPart<ReactNode> }>,
  component: string,
  descriptor: ClientDescriptor<S>,
  branches: ReadonlyMap<string, Branch> | undefined,
): ReactNode {
  const copied = toJsonRecord(descriptor.props, `The props of ${component}`, unbounded());
  const part: ClientPart<ReactNode> = {
    // A record copied is a record put in order.
    props: inOrder(selectedProps(copied, branches)) as Readonly<Record<string, Json>>,
    slots: descriptor.slots as Readonly<Record<string, ReactNode>>,
    states: statesOf(component, descriptor.states),
  };
  return createElement(Client, { part });
}

/**
 * What a component's root renders of what its server part answered (`answered`): its client part,
 * handed to `Client` — the component's Client Component, or the view that renders it — or, where
 * the server part answered before its client part, what it answered. Of `reads`, where the
 * framework's build checked them, the props of each are kept to what is read of them.
 */
export function renderPart<S extends StateInputs>(
  Client: ComponentType<{ readonly part: ClientPart<ReactNode> }>,
  component: string,
  answered: ClientDescriptor<S> | ReactNode,
  reads?: RootReads,
): ReactNode {
  const branches = verifiedBranches(reads);
  if (typeof answered !== 'object' || answered === null || !MADE.has(answered)) {
    return renderedTree(answered as ReactNode, branches);
  }
  return placed(Client, component, answered as ClientDescriptor<S>, branches?.props);
}

/** `answered`, each Client Component's props in it kept to what `branches` say it reads. */
function renderedTree(answered: ReactNode, branches: ReadBranches | undefined): ReactNode {
  return branches?.elements === undefined
    ? answered
    : selectedElements(answered, branches.elements);
}

/**
 * What the root of a component of no state renders of what its server part answered: what it
 * answered, each Client Component's props in it kept to what `reads` say it reads, where the
 * framework's build checked them.
 */
export function renderTree(answered: ReactNode, reads: RootReads): ReactNode {
  return renderedTree(answered, verifiedBranches(reads));
}
