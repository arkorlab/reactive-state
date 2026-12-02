import {
  isExpressionStatement,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isReturnStatement,
  isTaggedTemplateExpression,
  isVariableStatement,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { objectInputWrittenKey } from '../src/compiler/native-object-input-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { elementArguments } from '../src/compiler/write-element-arguments.ts';
import { declaredValues } from '../src/compiler/write-origin-values.ts';
import { staticAbortReason } from '../src/compiler/write-static-abort-reason.ts';

describe('the keys an object input writes', () => {
  it.each([
    ['cfg.enabled === true', undefined],
    ['!cfg.enabled', undefined],
    ['-cfg.enabled', undefined],
    ['cfg.enabled += 1', 'enabled'],
    ['++cfg.enabled', 'enabled'],
    ['cfg.enabled--', 'enabled'],
    ['delete (cfg.enabled)', 'enabled'],
  ])('identifies the write in %s', (source, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'object.ts', `${source};`);
    const statement = parsed.sourceFile.statements[0];
    assert(statement !== undefined && isExpressionStatement(statement));

    expect(objectInputWrittenKey(statement.expression)).toBe(expected);
  });
});

describe('native abort reason origins', () => {
  it.each([
    ["AbortSignal.abort('finished').reason;", "'finished'"],
    ['AbortSignal.abort().reason;', undefined],
    ['AbortSignal.abort(undefined).reason;', undefined],
    ['AbortSignal.abort(void 0).reason;', undefined],
    ['const missing = undefined; AbortSignal.abort(missing).reason;', undefined],
    ["export {}; const undefined = 'local'; AbortSignal.abort(undefined).reason;", 'undefined'],
    ["Reflect.apply(AbortSignal.abort, AbortSignal, ['finished']).reason;", "'finished'"],
    [
      "globalThis.Reflect.apply(AbortSignal.abort, AbortSignal, ['finished']).reason;",
      "'finished'",
    ],
    [
      "Reflect.apply = () => ({ reason: 'other' }); Reflect.apply(AbortSignal.abort, AbortSignal, ['finished']).reason;",
      undefined,
    ],
    [
      "globalThis.Reflect.apply = () => ({ reason: 'other' }); Reflect.apply(AbortSignal.abort, AbortSignal, ['finished']).reason;",
      undefined,
    ],
  ])('identifies a source-provided reason in %s', (source, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'abort.ts', source);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));

    expect(staticAbortReason(statement.expression, [])?.value.getText()).toBe(expected);
  });
});

describe('a binding selected from a declaration pattern', () => {
  it('retains the selected initial value, default and subsequent assignment', () => {
    const source =
      "let { label: selected = 'default', other } = cfg; selected = 'updated'; other = 'other';";
    using api = openTypeScript();
    using parsed = parseModule(api, 'pattern.ts', source);
    const statement = parsed.sourceFile.statements[0];
    assert(statement !== undefined && isVariableStatement(statement));
    const declaration = statement.declarationList.declarations[0];
    assert(declaration !== undefined);

    expect(
      declaredValues(declaration, 'selected', declaration).map(({ value }) => value.getText()),
    ).toStrictEqual(['cfg', "'default'", "'updated'"]);
  });
});

describe('a method used as a template tag', () => {
  it.each([
    ['holder.tag`plain`', ['holder']],
    [`holder["tag"]\`label: \${label}\``, ['label', 'holder']],
  ])('retains the receiver in %s', (tagged, expected) => {
    const source = `const holder = { tag() { return this.label; }, label: 'label' }; ${tagged};`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'tag.ts', source);
    const [declared, statement] = parsed.sourceFile.statements;
    assert(declared !== undefined && isVariableStatement(declared));
    const object = declared.declarationList.declarations[0]?.initializer;
    assert(object !== undefined && isObjectLiteralExpression(object));
    const method = object.properties.find(isMethodDeclaration);
    const returned = method?.body?.statements[0];
    assert(method !== undefined && returned !== undefined && isReturnStatement(returned));
    assert(returned.expression !== undefined);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isTaggedTemplateExpression(statement.expression),
    );

    expect(
      elementArguments(
        method,
        returned.expression,
        { borrowed: false, call: statement.expression },
        [],
      ).map(({ value }) => value.getText()),
    ).toStrictEqual(expected);
  });
});
