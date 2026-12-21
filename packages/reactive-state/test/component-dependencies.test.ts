import {
  type Identifier,
  isIdentifier,
  isJsxElement,
  isJsxSelfClosingElement,
  type Node,
} from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { analyzeComponent, type Component } from '../src/compiler/analyze.ts';
import { clientConstantPlacement } from '../src/compiler/client-constant-placement.ts';
import { bindingsOf } from '../src/compiler/component-bindings.ts';
import { ComponentDependencies } from '../src/compiler/component-dependencies.ts';
import { failIn } from '../src/compiler/errors.ts';
import { fixedRegionChild } from '../src/compiler/fixed-region-child.ts';
import type { HookDefinition } from '../src/compiler/hooks.ts';
import { Modules } from '../src/compiler/modules.ts';
import { resolveSides, type Sides } from '../src/compiler/sides.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const HOOKS: Partial<Record<string, HookDefinition>> = {};
const FILE = 'counter.reactive.tsx';

function withComponent(
  lines: readonly string[],
  check: (component: Component, modules: Modules) => void,
): void {
  using api = openTypeScript();
  using modules = new Modules(api, process.cwd());
  using parsed = parseModule(
    api,
    FILE,
    [
      "import Child from '@/child.reactive';",
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      ...lines,
    ].join('\n'),
  );
  const { sourceFile } = parsed;
  const component = analyzeComponent({
    classify: () => ({ file: 'child.reactive.tsx', id: 'child', kind: 'component' }),
    fail: failIn(sourceFile, FILE),
    fileName: FILE,
    hookOf: (binding) => HOOKS[binding.exported],
    id: 'counter',
    sourceFile,
  });
  check(component, modules);
}

function withGraph(
  body: string,
  check: (graph: ComponentDependencies, component: Component, sides: Sides) => void,
): void {
  withComponent(
    [
      'export default function Counter({ initial: seed, step }: { initial: number; step: number }) {',
      'const [value, setValue] = useReactiveState(seed);',
      body,
      '}',
    ],
    (component, modules) => {
      const sides = resolveSides({ component, file: FILE, modules });
      check(new ComponentDependencies(component, sides), component, sides);
    },
  );
}

/** Each node as a name or another node, and its text, in the order a set holds them. */
function described(nodes: Iterable<Node>, component: Component): readonly string[] {
  return [...nodes].map(
    (node) => `${isIdentifier(node) ? 'name' : 'node'} ${node.getText(component.sourceFile)}`,
  );
}

/** What the graph of a component answers of its returned markup and of its props' reads. */
function answersOf(component: Component, sides: Sides) {
  const graph = new ComponentDependencies(component, sides);
  const { props } = component;
  const returned = component.render?.exits[0];
  if (returned === undefined) throw new Error('Missing returned markup');
  return {
    browser: described(graph.dependenciesOf(returned, 'browser'), component),
    browserReads: props.map((prop) => described(graph.readsOf(prop.local, 'browser'), component)),
    opaque: graph.hasOpaqueScope(returned),
    reads: props.map((prop) => described(graph.readsOf(prop.local), component)),
    source: described(graph.dependenciesOf(returned), component),
  };
}

describe('component boundary dependencies', () => {
  it('follows captures and derived values and distinguishes authority initialization from browser reads', () => {
    withGraph(
      [
        'const next = value + step;',
        'const save = () => setValue(next);',
        'return <button onClick={save} />;',
      ].join('\n'),
      (graph, component) => {
        const returned = component.render?.exits[0];
        const [seed, step] = component.props;
        const [next, save] = component.constants;
        const [state] = component.states;
        if (
          returned === undefined ||
          seed === undefined ||
          step === undefined ||
          next === undefined ||
          save === undefined ||
          state?.kind !== 'state'
        )
          throw new Error('Missing counter bindings');
        const source = graph.dependenciesOf(returned);
        const browser = graph.dependenciesOf(returned, 'browser');
        for (const node of [step.element, step.local, next, save, state.statement, state.value]) {
          expect(source.has(node)).toBe(true);
          expect(browser.has(node)).toBe(true);
        }

        expect(source.has(seed.element)).toBe(true);
        expect(browser.has(seed.element)).toBe(false);
        expect(
          [...graph.readsOf(step.local)].map((read) => read.parent.getText(component.sourceFile)),
        ).toStrictEqual(['value + step']);
        expect(graph.readsOf(step.element)).toStrictEqual(graph.readsOf(step.local));
        expect(graph.readsOf(state.statement).size).toBe(2);
      },
    );
  });

  it('keeps literal-looking markup in place when its subtree contains a generated slot', () => {
    withGraph(
      'return <button><span><i /><b /></span><b><i /></b></button>;',
      (graph, component, sides) => {
        const root = component.render?.exits[0]?.expression;
        if (root === undefined || !isJsxElement(root)) throw new Error('Expected a button');
        const [span] = root.children;
        const [unit] = span !== undefined && isJsxElement(span) ? span.children : [];
        if (unit === undefined || !isJsxSelfClosingElement(unit))
          throw new Error('Expected a leaf');
        const withSlot = new ComponentDependencies(component, {
          ...sides,
          slots: [{ unit, child: true, name: 's0' }],
        });

        expect(fixedRegionChild([root], graph)).toBe(span);
        expect(fixedRegionChild([root], withSlot)).toBeUndefined();
      },
    );
  });

  it('follows the generated site input beside a fixed authority slot', () => {
    withGraph(
      'return <section><Child step={step} /><Child step={value} /></section>;',
      (graph, component, sides) => {
        const [slot] = sides.slots;
        const [site] = sides.sites;
        const [state] = component.states;
        const [seed, step] = component.props;
        if (
          slot === undefined ||
          site === undefined ||
          seed === undefined ||
          step === undefined ||
          state?.kind !== 'state'
        )
          throw new Error('Missing site or slot');
        const browser = graph.dependenciesOf([slot.unit, site.element], 'browser');

        expect(browser.has(slot.unit)).toBe(true);
        expect(browser.has(site.element)).toBe(true);
        expect(browser.has(state.value)).toBe(true);
        expect(browser.has(seed.local)).toBe(false);
        expect(browser.has(step.local)).toBe(false);
        expect(graph.dependenciesOf(slot.unit).has(step.local)).toBe(true);
      },
    );
  });

  it('ignores type and property names and a nested parameter but keeps a free eval in a reachable closure', () => {
    withGraph(
      [
        'const closed = (part: { step: typeof step }) => part.step;',
        'const inspect = () => eval("value");',
        'return <button onClick={inspect}>{closed({ step: value })}</button>;',
      ].join('\n'),
      (graph, component) => {
        const [closed] = component.constants;
        const [, step] = component.props;
        const returned = component.render?.exits[0];
        if (closed === undefined || returned === undefined || step === undefined)
          throw new Error('Missing closure bindings');

        expect(graph.readsOf(step.local).size).toBe(0);
        expect(graph.hasOpaqueScope(closed)).toBe(false);
        expect(graph.hasOpaqueScope(returned)).toBe(true);
      },
    );
  });

  it('reads the top-level bindings and their reads of the syntax alone, with no sides', () => {
    withComponent(
      [
        'export default function Counter({ initial: seed, step }: { initial: number; step: number }) {',
        'const [value, setValue] = useReactiveState(seed);',
        'const next = value + step;',
        'const inspect = () => eval("next");',
        'return <button onClick={() => setValue(next)} onBlur={inspect}><Child step={step} /></button>;',
        '}',
      ],
      (component) => {
        const bindings = bindingsOf(component);
        const readsOf = (binding: Node): readonly string[] =>
          described(bindings.reads.get(binding) ?? [], component);
        const definedIn = ([name, definition]: readonly [Identifier, Node]): string =>
          `${name.text} in ${definition.getText(component.sourceFile)}`;
        const namesItsBinding = ([read, binding]: readonly [Identifier, Identifier]): boolean =>
          binding === bindings.names.get(read.text);
        const [, step] = component.props;
        const [state] = component.states;
        const [next] = component.constants;
        if (step === undefined || next === undefined || state?.kind !== 'state')
          throw new Error('Missing counter bindings');

        expect(bindingsOf(component)).toBe(bindings);
        expect([...bindings.names.keys()]).toStrictEqual([
          'useReactiveState',
          'Child',
          'Counter',
          'seed',
          'step',
          'value',
          'setValue',
          'next',
          'inspect',
        ]);
        expect([...bindings.definitions].map((entry) => definedIn(entry))).toStrictEqual([
          'seed in initial: seed',
          'step in step',
          'value in const [value, setValue] = useReactiveState(seed);',
          'setValue in const [value, setValue] = useReactiveState(seed);',
          'next in const next = value + step;',
          'inspect in const inspect = () => eval("next");',
        ]);
        expect({
          next: readsOf(next),
          state: readsOf(state.statement),
          step: readsOf(step.local),
          stepElement: readsOf(step.element),
          value: readsOf(state.value),
        }).toStrictEqual({
          next: ['name next'],
          state: ['name value', 'name setValue'],
          step: ['name step', 'name step'],
          stepElement: ['name step', 'name step'],
          value: ['name value'],
        });
        expect([...bindings.bindingAt.keys()].map((read) => read.text)).toStrictEqual([
          'useReactiveState',
          'seed',
          'value',
          'step',
          'setValue',
          'next',
          'inspect',
          'Child',
          'step',
        ]);
        expect([...bindings.bindingAt].every((entry) => namesItsBinding(entry))).toBe(true);
        expect(described(bindings.implicit, component)).toStrictEqual(['name eval']);
      },
    );
  });

  it('answers of a component whose constant placement moved a constant to the client as before', () => {
    withComponent(
      [
        'export default function Counter({ initial: seed, open }: { initial: number; open: boolean }) {',
        "const label = open ? 'Open' : 'Closed';",
        'const [value, setValue] = useReactiveState(seed);',
        'const inspect = () => eval("value");',
        'return <button onClick={() => setValue(value + 1)} onBlur={inspect}>{label} {value}</button>;',
        '}',
      ],
      (original, modules) => {
        const placed = clientConstantPlacement(original);
        // The original's own sides are refused (`label` is the server's); it is read with the
        // placed component's, which name nodes of the same syntax tree.
        const sides = resolveSides({ component: placed, file: FILE, modules });
        const answers = {
          browser: [
            'name value',
            'node const [value, setValue] = useReactiveState(seed);',
            'name label',
            "node const label = open ? 'Open' : 'Closed';",
            'name open',
            'node open',
            'name inspect',
            'node const inspect = () => eval("value");',
            'name setValue',
          ],
          browserReads: [[], ['name open']],
          opaque: true,
          reads: [['name seed'], ['name open']],
          source: [
            'name value',
            'node const [value, setValue] = useReactiveState(seed);',
            'name seed',
            'node initial: seed',
            'name useReactiveState',
            'name label',
            "node const label = open ? 'Open' : 'Closed';",
            'name open',
            'node open',
            'name inspect',
            'node const inspect = () => eval("value");',
            'name setValue',
          ],
        };

        expect(original.server).toHaveLength(1);
        expect(placed.server).toHaveLength(0);
        expect(answersOf(original, sides)).toStrictEqual(answers);
        expect(answersOf(placed, sides)).toStrictEqual(answers);
        expect(bindingsOf(placed)).toBe(bindingsOf(original));
      },
    );
  });
});
