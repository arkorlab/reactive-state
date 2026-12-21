import {
  type CallExpression,
  type ExpressionStatement,
  isExpressionStatement,
  type Identifier,
  isCallExpression,
  isIdentifier,
  isPropertySignatureDeclaration,
  isStringLiteral,
  isTypeLiteralNode,
  type Node,
  type SourceFile,
  type VariableStatement,
} from 'typescript/ast';

import { type Component, type HookCall } from './analyze.ts';
import { browserName, declaredState, subscription } from './client-lines.ts';
import type { IndependentControl, IndependentControls } from './client-subtree.ts';
import { runtimeImport } from './compiled-hook-imports.ts';
import type { CompiledComponent } from './emit-app.ts';
import { header } from './emit-authority.ts';
import type { PublicShape } from './emit-client-parameters.ts';
import type { SiteInput } from './frames.ts';
import { hookPattern, type Injected, injectedNames } from './hook-result-demands.ts';
import type { HookDefinition } from './hooks.ts';
import { importDeclarations, type ImportLine } from './imports.ts';
import { retainedClientProps } from './jsx-text-props.ts';
import { memoModuleLines } from './memo-directives.ts';
import type { ModuleClass } from './modules.ts';
import type { nativeLocalStates } from './native-local-states.ts';
import { bindingIdentifiers } from './scope.ts';
import { canBindField, type Subscription } from './server-inputs.ts';
import { reads, type Sides } from './sides.ts';
import type { Site } from './sites.ts';
import { indentAt, literal, type Rewrite, splicedFrom, textOf, unusedName } from './splice.ts';
import type { StateDeclaration } from './statements.ts';
import { typeNames } from './type-names.ts';
import type { ApplySite, Writes } from './updaters.ts';

/**
 * What a component's Client Component (`<id>.client.tsx`) is printed of, for a component with state
 * (`print-boundary.ts`): its imports, its props, and its states, its constants and its JSX as the
 * component wrote them — and nothing of the server part — save that each state the authority
 * evaluates is given what the authority made of it (`stateOf(part, "title")`), each reactive child
 * kept here is the slot the authority rendered (`slotOf(part, "s0")`) or the dynamic site it
 * renders at, shown for the inputs the browser holds (`sites.of("d0", { filter })`) under the
 * conditions as written, and each registered update names its updater (`setEstimate.compiled("u_…",
 * { step }, …)`).
 */

/** The module the browser's half of the framework is, which the Client Component imports. */
const REACT = '@arkorlab/reactive-state/react';

export interface ClientInput {
  readonly packageReact: (projectedHook?: string) => boolean;
  readonly projectedHooks?: ReadonlyMap<HookDefinition, string> | undefined;
  readonly component: Component;
  readonly sides: Sides;
  readonly writes: Writes;
  /** Where an output imports a module the compile writes a copy or a stub of, from this one; none for another. */
  readonly outputOf: (target: ModuleClass) => string | undefined;
  /**
   * The suffix of the output beside it that declares the component's `States`: its program
   * (`.authority.mts`) unless said, or, of a build that runs no authority, its root (`.root.tsx`).
   */
  readonly statesModule?: string | undefined;
  /**
   * The browser's half of the framework the client imports: `REACT` unless said, or, of a build
   * that runs no authority, the half that reaches nothing of the authority's (`./no-authority/client`).
   */
  readonly runtimeModule?: string | undefined;
}

/** The module the client imports the framework's browser half from (`ClientInput['runtimeModule']`). */
export function runtimeModuleOf(input: Pick<ClientInput, 'runtimeModule'>): string {
  return input.runtimeModule ?? REACT;
}

/**
 * Each control as the client module declares it: by a name of its own (`local`), exported by the
 * view's name of it, of its place in the JSX — the first, where the view resolves an application's
 * own client, as the default too.
 */
export function declaredControls(
  { component, resolveClient }: Pick<CompiledComponent, 'component' | 'resolveClient'>,
  subtree: IndependentControls,
): readonly (IndependentControl & {
  readonly local: string;
  readonly exports: readonly string[];
})[] {
  const firstNames = ['FirstControl', 'SecondControl'];
  return subtree.controls.map((control, index) => {
    const name = firstNames[index] ?? `Control${String(index + 1)}`;
    const exports = index === 0 && resolveClient === true ? ['default', name] : [name];
    const local = unusedName(name, (candidate) => component.declared.has(candidate));
    return { ...control, exports, local };
  });
}

/** What a client's code uses of the framework's browser half, beside the states its sides hold. */
export interface RuntimeUsage {
  readsSlots: boolean;
  hasChildInputs: boolean;
  usesReactiveState: boolean;
}

/**
 * The names a client imports of the framework's browser half: the part's type where a signature
 * names it (`needsPartType`), and what its code uses.
 */
export function runtimeNames(sides: Sides, needsPartType: boolean, usage: RuntimeUsage): string {
  return [
    needsPartType ? 'type ClientPartProps' : undefined,
    usage.hasChildInputs ? 'type StateInput' : undefined,
    sides.evaluated.some((entry) => entry.kind === 'subscription' && entry.lookup === 'local')
      ? 'localOf'
      : undefined,
    usage.readsSlots ? 'slotOf' : undefined,
    sides.evaluated.some((entry) => canBindField(entry)) ? 'stateOf' : undefined,
    usage.usesReactiveState ? 'useReactiveState' : undefined,
    sides.sites.length > 0 ? 'useSites' : undefined,
  ]
    .filter((name) => name !== undefined)
    .join(', ');
}

/** The suffix of the output that declares the component's `States` (`ClientInput['statesModule']`). */
function statesModuleOf(input: ClientInput): string {
  return input.statesModule ?? '.authority.mts';
}

/**
 * What a client's module opens with, to the blank line before its first function: its header and
 * directives, and its imports — of the framework's browser half (`runtime`), of React's `useState`
 * by the name it lowers local states to (`native`), the `others` a private child needs, the
 * component's own (`components`), and its `States`.
 */
export function clientHead(
  input: ClientInput,
  imports: {
    readonly runtime: string;
    readonly native: string | undefined;
    readonly others: readonly string[];
    readonly components: readonly string[];
  },
): readonly string[] {
  const { component, sides } = input;
  const { native, runtime } = imports;
  const name = component.id.slice(component.id.lastIndexOf('/') + 1);
  return [
    header(`${component.id}.reactive.tsx`),
    "'use client';",
    ...memoModuleLines(component),
    '',
    ...(runtime.length > 0 ? [`import { ${runtime} } from '${runtimeModuleOf(input)}';`] : []),
    ...(native === undefined ? [] : [`import { useState as ${native} } from 'react';`]),
    ...imports.others,
    ...imports.components,
    ...(sides.evaluated.length > 0
      ? [`import type { States } from './${name}${statesModuleOf(input)}';`]
      : []),
    '',
  ];
}

/** The prop bindings still needed by the retained code of a client handed what `shape` names. */
export function clientProps(
  { component, sides }: ClientInput,
  { projection, textProps }: PublicShape,
): Component['props'] {
  if (projection !== undefined) return [];
  return retainedClientProps(component, sides.browser, textProps).values;
}

/** Eager-only values are read after initialization so generated locals remain used. */
export function clientStatementLines(
  statement: VariableStatement | ExpressionStatement,
  { component, sides }: ClientInput,
  rewrite: Rewrite,
): readonly string[] {
  const { sourceFile } = component;
  const line = splicedFrom(statement, statement.pos, sourceFile, rewrite).replace(/^\n+/u, '');
  if (isExpressionStatement(statement)) return [line];
  const indent = indentAt(sourceFile.text, statement.getStart(sourceFile));
  const unused = statement.declarationList.declarations
    .flatMap((declaration) => bindingIdentifiers(declaration.name))
    .filter((name) => !reads(sides.browser, name.text));
  return [line, ...unused.map((name) => `${indent}void ${textOf(name, sourceFile, rewrite)};`)];
}

/** The imports for projected calls and the original modules the client still evaluates in source order. */
export function projectedImports({ component, outputOf, projectedHooks }: ClientInput): {
  readonly names: ReadonlyMap<string, { readonly from: string; readonly file: string }>;
  readonly originals: ReadonlyMap<string, string>;
} {
  const names = new Map<string, { from: string; file: string }>();
  const originals = new Map<string, string>();
  if (projectedHooks === undefined || projectedHooks.size === 0) return { names, originals };
  for (const state of component.states) {
    if (state.kind !== 'hook') continue;
    const emitted = projectedHooks.get(state.hook);
    if (emitted === undefined) continue;
    const { file, id } = state.hook.module;
    const target: ModuleClass = { file, id, kind: 'hooks' };
    const original = outputOf(target);
    const projected = outputOf({ ...target, id: `${id}.projected` });
    if (original !== undefined && projected !== undefined) {
      names.set(state.callee.text, { from: projected, file: emitted });
      originals.set(projected, original);
    }
  }
  return { names, originals };
}

/** The imports the Client Component writes of the component's: what its code reads, and the types it names. */
export function importsOf(input: ClientInput, propTypes: ReadonlySet<string>): readonly string[] {
  const { component, sides } = input;
  const projected = projectedImports(input);
  const lines: ImportLine[] = [];
  for (const module of component.modules) {
    const output = input.outputOf(module.target);
    for (const binding of module.bindings) {
      const name = binding.name.text;
      if (
        (sides.browser.values.has(name) || sides.file?.browser.values.has(name) === true) &&
        !binding.typeOnly
      ) {
        const original = runtimeImport(binding, input.outputOf);
        lines.push({ ...original, from: projected.names.get(name)?.from ?? original.from });
      } else if (sides.browser.types.has(name) || propTypes.has(name)) {
        const typed = module.target.kind === 'hooks' ? output : undefined;
        lines.push({ binding, from: typed ?? module.written, typeOnly: true });
      }
    }
  }
  return importDeclarations(lines, projected.originals);
}

/**
 * The type of the props the Client Component reads, as the component types them: of a type literal,
 * the members it reads, read-only; of a named type, those of its properties. Of a client that reads
 * none, which writes no type of them (`propsLines`), no name of one.
 */
export function clientPropsType(
  component: Component,
  names: readonly string[],
): { readonly text: string; readonly names: ReadonlySet<string> } {
  const { propsType, sourceFile } = component;
  if (propsType === undefined || names.length === 0) {
    return { names: new Set(), text: 'Readonly<Record<string, unknown>>' };
  }
  if (!isTypeLiteralNode(propsType)) {
    const text = propsType.getText(sourceFile);
    return {
      names: typeNames(propsType),
      text: `Readonly<Pick<${text}, ${names.map((name) => literal(name)).join(' | ')}>>`,
    };
  }
  const members = propsType.members.filter((member) => {
    return (
      isPropertySignatureDeclaration(member) &&
      (isIdentifier(member.name) || isStringLiteral(member.name)) &&
      names.includes(member.name.text)
    );
  });
  const used = new Set<string>();
  for (const member of members) {
    for (const each of typeNames(member)) {
      used.add(each);
    }
  }
  const text = members.map((member) => {
    const written = member.getText(sourceFile).replace(/[,;]$/u, '');
    return written.startsWith('readonly ') ? written : `readonly ${written}`;
  });
  return { names: used, text: `{ ${text.join('; ')} }` };
}

/**
 * What the Client Component gives `useReactiveState` of a state the authority started: a local
 * one's value (`localOf`), whose setter is React's own, or what may bind a field (`stateOf`).
 */
function inputOf(state: Subscription): string {
  const key = literal(state.key);
  return `${state.lookup === 'local' ? 'localOf' : 'stateOf'}<States[${key}]>(part, ${key})`;
}

/** The line a state is declared with in the Client Component. */
export function stateLine(
  state: HookCall | StateDeclaration,
  input: ClientInput,
  rewrite: Rewrite,
  childOwns: boolean,
): string {
  const { component, sides } = input;
  const { sourceFile } = component;
  const indent = indentAt(sourceFile.text, state.statement.getStart(sourceFile));
  if (state.kind === 'state') {
    const evaluated = sides.evaluated.find((each) => each.state === state);
    if (evaluated?.kind === 'initial') {
      const key = literal(evaluated.key);
      const value = `(part.states[${key}] as { readonly value: States[${key}] }).value`;
      const call = textOf(state.call, sourceFile, (node) =>
        node === state.input ? value : (evaluated.state.typeQueries.get(node) ?? rewrite(node)),
      );
      return declaredState(state, input, call);
    }
    // Resolve a private child's input at its original position before the child subscribes to it.
    if (childOwns && evaluated !== undefined)
      return `${indent}const ${state.value.text} = ${inputOf(evaluated)};`;
    const call =
      evaluated === undefined
        ? textOf(state.call, sourceFile, rewrite)
        : subscription(inputOf(evaluated));
    return declaredState(state, input, call);
  }
  const browser = (identifier: Identifier | undefined): string => browserName(sides, identifier);
  const injected = injectedNames(component, sides);
  const args = state.call.arguments.map((argument, index) => {
    const fed = state.hook.feeds.get(index);
    if (fed === undefined) {
      return textOf(argument, sourceFile, rewrite);
    }
    const key = `${state.prefix}${fed}`;
    const evaluated = sides.evaluated.find((each) => each.key === key);
    if (evaluated?.kind !== 'subscription') throw new Error('Missing hook input');
    return inputOf(evaluated);
  });
  const typeArguments =
    state.call.typeArguments === undefined
      ? ''
      : `<${state.call.typeArguments.map((type) => textOf(type, sourceFile, rewrite)).join(', ')}>`;
  const call = `${state.callee.text}${typeArguments}(${args.join(', ')})`;
  const pattern = hookPattern(state, { browser, injected });
  return pattern === '' ? `${indent}${call};` : `${indent}const ${pattern} = ${call};`;
}

/**
 * What a site is shown with: the states it is rendered of, `{ filter }`, and those the conditions it
 * stands under alone read, `{ showDetails }`, where there are any — sent beside them for the
 * authority to check the conditions with, though what the site shows is the same for any of them.
 * Each by its key, the value the Client Component holds of it.
 */
function siteValues(site: Site, injected: Injected): readonly string[] {
  const guarded = site.sent.filter((each) => site.inputs.every((input) => input.key !== each.key));
  const own = objectOf(site.inputs, injected);
  return guarded.length === 0 ? [own] : [own, objectOf(guarded, injected)];
}

/** An object literal of the values `inputs` hold, each by its key: `{ filter }`. */
function objectOf(inputs: readonly SiteInput[], injected: Injected): string {
  if (inputs.length === 0) {
    return '{}';
  }
  const entries = inputs.map((input) => {
    const { browser } = input;
    const value =
      browser.kind === 'name'
        ? browser.name.text
        : (injected.get(browser.call.prefix)?.get(browser.item) ?? '');
    return value === input.key ? value : `${literal(input.key)}: ${value}`;
  });
  return `{ ${entries.join(', ')} }`;
}

/**
 * The rewrite of the browser's code: each slot and each site as what the authority rendered there,
 * each update registered.
 */
export function clientRewrite(
  input: ClientInput,
  typeOnly: ReadonlyMap<Node, string>,
  native: ReturnType<typeof nativeLocalStates>,
): Rewrite {
  const substitutions = new Map<Node, string>(typeOnly);
  if (native !== undefined) {
    for (const state of native.states) substitutions.set(state.call.expression, native.name);
  }
  const { component, sides, writes } = input;
  const { sourceFile } = component;
  const injected = injectedNames(component, sides);
  const rewrite: Rewrite = (node: Node) => {
    const replacement = substitutions.get(node) ?? sides.browser.queries?.get(node);
    if (replacement !== undefined) return replacement;
    const slot = sides.slots.find((each) => each.unit === node);
    if (slot !== undefined) {
      const shown = `slotOf(part, ${literal(slot.name)})`;
      return slot.child ? `{${shown}}` : shown;
    }
    const dynamic = sides.sites.find((each) => each.element === node);
    if (dynamic !== undefined) {
      const [own = '{}', ...guarded] = siteValues(dynamic, injected);
      const { list } = dynamic;
      const entry =
        list === undefined
          ? []
          : [`{ item: ${list.item.text}, key: ${textOf(list.key, sourceFile, rewrite)} }`];
      const shown = `sites.${list === undefined ? 'of' : 'item'}(${[literal(dynamic.name), own, ...entry, ...guarded].join(', ')})`;
      return dynamic.child ? `{${shown}}` : shown;
    }
    const site = isCallExpression(node) ? writes.calls.get(node) : undefined;
    return site === undefined || !isCallExpression(node)
      ? undefined
      : compiledCall(node, site, { rewrite, sourceFile });
  };
  return rewrite;
}

/** `setEstimate(current => …)` as the browser runs it: `setEstimate.compiled("u_…", { step }, current => …)`. */
export function compiledCall(
  call: CallExpression,
  site: ApplySite,
  context: { readonly rewrite: Rewrite; readonly sourceFile: SourceFile },
): string {
  const { rewrite, sourceFile } = context;
  const [argument] = call.arguments;
  // The capture is sent before the updater runs. Check the inferred type at this exact
  // point in the caller's flow, including when a named updater has multiple call sites.
  const captures = site.update.captures.map(({ name, type, checkAtCall }) =>
    checkAtCall === true ? `${name}: ${name} satisfies ${type}` : name,
  );
  const captured = captures.length === 0 ? '{}' : `{ ${captures.join(', ')} }`;
  const predicted = argument === undefined ? '' : textOf(argument, sourceFile, rewrite);
  return `${textOf(call.expression, sourceFile, rewrite)}.compiled(${literal(site.id)}, ${captured}, ${predicted})`;
}
