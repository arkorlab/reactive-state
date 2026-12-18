import {
  isArrowFunction,
  isCallExpression,
  isFunctionExpression,
  isIdentifier,
  type Node,
  type SourceFile,
} from 'typescript/ast';
import { API, ScriptKind } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { browserOnlyIn } from '../src/compiler/browser-only.ts';

/**
 * A cast in angle brackets, `<any>items.values`, hands on what it is written of, as `as` does, in a
 * module of `.ts` — and `unwrapped` leaves it. What reads what a Client Component's `.ts` module calls
 * its hooks by looks through it itself, as `code-globals.ts` does.
 */

const BROWSER = [
  {
    lines: ['export function useStamp() {', '  useEffect(() => marker());', '}'],
    skipped: true,
    what: 'an effect of React',
  },
  {
    lines: ['export function useStamp() {', '  (<any>useEffect)(() => marker());', '}'],
    skipped: true,
    what: 'an effect of React, cast',
  },
  {
    lines: ['export function useStamp() {', '  useEffect(<any>(() => marker()));', '}'],
    skipped: true,
    what: 'the callback of an effect, cast',
  },
  {
    lines: ['export function useStamp() {', '  (<any>React).useEffect(() => marker());', '}'],
    skipped: true,
    what: 'an effect of React imported whole, cast',
  },
  {
    lines: [
      'export function useStamp() {',
      '  const handler = <any>useCallback(() => marker(), []);',
      '  useEffect(() => handler());',
      '}',
    ],
    skipped: true,
    what: "a constant of React's callback, cast, read by the browser alone",
  },
  {
    lines: [
      'export function useStamp(useEffect: (run: () => void) => void) {',
      '  (<any>useEffect)(() => marker());',
      '}',
    ],
    skipped: false,
    what: "a parameter's call, cast",
  },
  {
    lines: [
      'export function useStamp(run: (fn: () => void) => void) {',
      '  (<any>run)(() => marker());',
      '}',
    ],
    skipped: false,
    what: 'a function of the module, cast',
  },
] as const;

/** The function `() => marker()` `sourceFile` writes. */
function markedIn(sourceFile: SourceFile): Node {
  let marked: Node | undefined;
  const visit = (node: Node): void => {
    if (
      (isArrowFunction(node) || isFunctionExpression(node)) &&
      isCallExpression(node.body) &&
      isIdentifier(node.body.expression) &&
      node.body.expression.text === 'marker'
    ) {
      marked = node;
    }
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  if (marked === undefined) {
    throw new Error('No function `() => marker()` is written.');
  }
  return marked;
}

describe('a cast in angle brackets, read past by what reads beside the globals', () => {
  let api: API;

  beforeAll(() => {
    api = new API({ cwd: process.cwd() });
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  it.each(BROWSER)('reads the browser alone of $what', ({ lines, skipped }) => {
    const text = [
      "'use client';",
      "import * as React from 'react';",
      "import { useCallback, useEffect } from 'react';",
      ...lines,
      '',
    ].join('\n');
    using parsed = api.createSourceFile('stamp.ts', text, { scriptKind: ScriptKind.TS });
    const marked = markedIn(parsed.sourceFile);

    expect(browserOnlyIn(parsed.sourceFile)(marked)).toBe(skipped);
  });
});
