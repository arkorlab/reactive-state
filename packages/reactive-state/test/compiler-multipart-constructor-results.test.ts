import { isIdentifier, isNewExpression, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { constructedMultipart } from '../src/compiler/multipart-constructions.ts';
import { constructsFormData } from '../src/compiler/multipart-formdata.ts';
import { savedAwaitedRequestOptions } from '../src/compiler/multipart-saved-awaited-options.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('source-visible multipart constructor results', () => {
  it.each([
    [
      'class Parent extends Response { constructor(body) { super(body); } } class Body extends Parent { constructor(){ super(new FormData()); } }',
      true,
    ],
    [
      'class Parent extends Response { constructor(body) { super("text"); } } class Body extends Parent { constructor(){ super(new FormData()); } }',
      false,
    ],
    [
      'class Parent extends Response { constructor(){ super(new FormData()); } } class Body extends Parent {}',
      true,
    ],
    [
      'class Parent extends Response { constructor(body){ super(body); } } class Body extends Parent { constructor(){ super("text"); } }',
      false,
    ],
  ] as const)('reads the runtime construction in %s', (definition, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'multipart.tsx',
      `${definition} export function Widget(){return <p>{new Body().headers.get('content-type')}</p>;}`,
    );
    let found = false;
    const visit = (node: Node): void => {
      if (
        isNewExpression(node) &&
        isIdentifier(node.expression) &&
        node.expression.text === 'Body'
      ) {
        found =
          constructedMultipart(node, undefined, {
            bodies: () => [],
            read: (args, native) => {
              return native === 'Response' &&
                args[0] !== undefined &&
                constructsFormData(args[0], new Set())
                ? 'boundary'
                : undefined;
            },
          }) !== undefined;
      }
      node.forEachChild(visit);
    };
    visit(parsed.sourceFile);

    expect(found).toBe(expected);
  });

  it.each([
    ['new Request("/", opts)', true],
    ['Reflect.construct(Request, ["/", opts])', true],
    ['fetch("/", opts)', false],
    ['new Custom("/", opts)', false],
    ['Reflect.construct(Custom, ["/", opts])', false],
  ] as const)('only unwraps the saved options for %s', (use, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'opts.ts',
      `async function run() { const opts = await Promise.resolve({body: new FormData()}); ${use}; }`,
    );
    let saved = false;
    const visit = (node: Node): void => {
      if (
        isIdentifier(node) &&
        node.text === 'opts' &&
        savedAwaitedRequestOptions(node) !== undefined
      )
        saved = true;
      node.forEachChild(visit);
    };
    visit(parsed.sourceFile);

    expect(saved).toBe(expected);
  });
});
