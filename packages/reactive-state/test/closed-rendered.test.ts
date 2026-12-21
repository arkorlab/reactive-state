import {
  isCallExpression,
  isClassDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isMethodDeclaration,
  type Node,
} from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { outsideRendered } from '../src/compiler/closed-rendered.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * The closed rule of what of a component's browser part runs elsewhere than as it renders
 * (`closed-rendered.ts`), a row a form: the statements of a component, and the calls of `now…` and
 * `later…` among them that the read of what renders meets — each `now`, and no `later`.
 */

/** What a row says, and the component's statements. */
type Row = readonly [string, string];

/** What each row's module imports. */
const IMPORTS = [
  "import * as R from 'react';",
  "import React, { Children, useCallback, useEffect, useMemo, useMemo as remember, useReducer, useState, useSyncExternalStore } from 'react';",
  "import { load } from './load';",
].join('\n');

const ROWS: readonly Row[] = [
  ['a call written there', 'now();'],
  ['a function called where it is written', '(() => now())(); (function () { now(); })();'],
  [
    'the same within what wraps it',
    '((() => now()) as () => void)(); (() => now())!(); items.map((() => now()) satisfies () => void);',
  ],
  [
    'a function a name holds, and a declaration',
    'const f = () => later(); function g() { later(); }',
  ],
  [
    'a list’s methods that call it of each element, whatever it is called on',
    'items.map(() => now()); items.filter(() => now()).forEach(() => now()); items?.some(() => now()); items.reduce((all) => now(all), 0); load(id).toSorted(() => now());',
  ],
  ['such a method by its key', "items['map'](() => now());"],
  ['such a method of an empty list, as nothing is computed', '[].map(() => now());'],
  [
    'the functions that take it second',
    'Array.from(items, () => now()); Object.groupBy(items, () => now()); Map.groupBy(items, () => now()); Children.map(children, () => now()); React.Children.forEach(children, () => now());',
  ],
  [
    'React’s hooks that call it as the component renders, each at its place',
    'useMemo(() => now(), []); useState(() => now()); useReducer((s) => later(), 0, () => now()); useSyncExternalStore(() => later(), () => later(), () => now());',
  ],
  [
    'such a hook by another name, and as a member',
    'remember(() => now(), []); React.useMemo(() => now(), []); R.useState(() => now());',
  ],
  ['a callback and an effect', 'useCallback(() => later(), []); useEffect(() => { later(); });'],
  [
    'what any other call is handed',
    'load(() => later()); promise.then(() => later()); setTimeout(() => later()); new Map([[1, () => later()]]);',
  ],
  [
    'an event’s handler, and what a component is handed',
    'return <form action={() => later()}><Panel onPick={() => later()} render={() => later()} title={now()} /></form>;',
  ],
  [
    'an object’s methods and accessors, but their computed names',
    'const o = { [now()]() { later(); }, get [now()]() { return later(); }, f: () => later(), m(a = later()) {} };',
  ],
  [
    'a class’s members, but what its definition runs',
    'class C { @now() m(@now() a = later()) { later(); } constructor() { later(); } field = now(); static { now(); } }',
  ],
];

/** How often each name is called in `roots`, as the read of what renders meets them. */
function met(roots: readonly Node[], skips: (node: Node) => boolean): Record<string, number> {
  const calls: Record<string, number> = { later: 0, now: 0 };
  const visit = (node: Node): void => {
    if (skips(node)) {
      return;
    }
    if (isCallExpression(node) && isIdentifier(node.expression)) {
      const { text } = node.expression;
      calls[text] = (calls[text] ?? 0) + 1;
    }
    node.forEachChild(visit);
  };
  for (const root of roots) {
    visit(root);
  }
  return calls;
}

describe('the closed rule of what of a browser part runs as it renders', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  it.each(ROWS)('reads %s', (_what, body) => {
    const source = `${IMPORTS}\nexport default function Panel({ children, id, items, promise }: any) {\n${body}\n}`;
    using parsed = parseModule(api, 'panel.tsx', source);
    const panel = parsed.sourceFile.statements.find((each) => isFunctionDeclaration(each));
    const roots = panel?.body?.statements ?? [];
    const { later, now } = met(roots, outsideRendered(roots));

    expect(roots.length).toBeGreaterThan(0);
    expect({ later, now }).toStrictEqual({ later: 0, now: body.split('now(').length - 1 });
  });

  it('reads the defaults of a method’s parameters where its body is what renders', () => {
    using parsed = parseModule(
      api,
      'panel.ts',
      'export class Panel { render(a = now()) { now(); } other(a = later()) { later(); } }',
    );
    const { sourceFile } = parsed;
    const panel = sourceFile.statements.find((each) => isClassDeclaration(each));
    const render = panel?.members.find((each) => isMethodDeclaration(each));
    const roots = render?.body === undefined ? [] : [render.body];

    expect(met([sourceFile], outsideRendered(roots))).toStrictEqual({ later: 0, now: 2 });
    expect(met([sourceFile], outsideRendered([]))).toStrictEqual({ later: 0, now: 0 });
  });
});
