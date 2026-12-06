import { isCallExpression, isExpressionStatement, isGetAccessorDeclaration } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { accessorEnumerationGetters } from '../src/compiler/array-accessor-enumerations.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('native enumeration and JSON invocation roots', () => {
  it.each([
    {
      what: 'an inline spread shadows an earlier getter',
      source: 'Object.values({ get value() { return "old"; }, ...{ value: "fixed" } });',
      roots: [],
    },
    {
      what: 'an unread spread may retain an earlier getter',
      source: 'Object.values({ get value() { return "old"; }, ...fields });',
      roots: ['value'],
    },
    {
      what: 'a copied array element shadows an inherited getter',
      source: 'JSON.stringify({ __proto__: { get 0() { return "old"; } }, ...["fixed"] }, ["0"]);',
      roots: [],
    },
    {
      what: 'a copied array hole leaves an inherited getter',
      source: 'JSON.stringify({ __proto__: { get 0() { return "old"; } }, ...[, "next"] }, ["0"]);',
      roots: ['0'],
    },
    {
      what: 'a constant alias retains its serialization hook',
      source: 'const hook = () => "fixed"; const alias = hook; JSON.stringify({ toJSON: alias });',
      roots: ['() => "fixed"'],
    },
    {
      what: 'a shorthand retains its serialization hook',
      source: 'const toJSON = () => "fixed"; JSON.stringify({ toJSON });',
      roots: ['() => "fixed"'],
    },
  ])('$what', ({ source, roots }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'accessor-invocations.ts', source);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));
    assert(isCallExpression(statement.expression));

    expect(
      accessorEnumerationGetters(statement.expression).map((root) =>
        isGetAccessorDeclaration(root) ? root.name.getText() : root.getText(),
      ),
    ).toStrictEqual(roots);
  });
});
