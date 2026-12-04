import {
  isExpressionStatement,
  isObjectLiteralExpression,
  isVariableStatement,
  isTypeAliasDeclaration,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { databaseClients, databaseExports } from '../src/compiler/database-exports.ts';
import { setterAlong } from '../src/compiler/literal-setters.ts';
import { escapes } from '../src/compiler/literal-uses.ts';
import { admitsNone } from '../src/compiler/none-types.ts';
import { Summaries } from '../src/compiler/summaries.ts';
import { textTyped } from '../src/compiler/text-types.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('the value a literal setter stores', () => {
  it.each([
    ['direct parameter', 'this.stored = value;', { kind: 'within', keys: ['stored'] }],
    [
      'wrapped parameter',
      'this.stored = (value as unknown);',
      { kind: 'within', keys: ['stored'] },
    ],
    ['replaced parameter', 'value = external; this.stored = value;', { kind: 'any' }],
    [
      'conditionally replaced parameter',
      'if (flag) value = external; this.stored = value;',
      { kind: 'any' },
    ],
    ['shadowing local', '{ const value = external; this.stored = value; }', { kind: 'any' }],
    ['destructured reassignment', '({ value } = external); this.stored = value;', { kind: 'any' }],
    [
      'other local reassigned',
      '{ let value; value = external; } this.stored = value;',
      { kind: 'within', keys: ['stored'] },
    ],
    ['other argument', 'this.stored = external;', { kind: 'any' }],
    ['unused receiver', 'consume(value);', { kind: 'none' }],
  ] as const)('%s', (_name, body, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'setter.ts',
      `const box = { set count(value) {${body}} }; box;`,
    );
    const site = parsed.sourceFile.statements.at(-1);
    assert(site !== undefined && isExpressionStatement(site));

    expect(setterAlong(site.expression, ['count'])).toStrictEqual(expected);
  });
});

describe('a literal passed beyond its module', () => {
  it.each([
    ['box.field;', false],
    ['consume(box);', true],
    ['const alias = box;', true],
  ] as const)('%s', (use, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'escape.ts', `const box = { field: 1 }; ${use}`);
    const first = parsed.sourceFile.statements[0];
    const literal =
      first !== undefined && isVariableStatement(first)
        ? first.declarationList.declarations[0]?.initializer
        : undefined;
    assert(literal !== undefined && isObjectLiteralExpression(literal));

    expect(escapes(literal, () => false)).toBe(expected);
  });
});

describe('recursive write summaries', () => {
  it('propagates a write around a cycle and reuses its settled summary', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'cycle.ts', 'function a(){b()} function b(){a(); write()}');
    const [first, second] = parsed.sourceFile.statements;
    assert(first !== undefined && second !== undefined);
    let reads = 0;
    const summary = new Summaries<boolean, undefined>({
      least: false,
      most: true,
      limits: { deep: 8, passes: 4 },
      same: (before, after) => before === after,
      read(fn): boolean {
        reads += 1;
        const child = summary.of(fn === first ? second : first, undefined);
        return child || fn === second;
      },
    });

    expect(summary.of(first, undefined)).toBe(true);

    const settled = reads;

    expect(summary.of(second, undefined)).toBe(true);

    expect(reads).toBe(settled);
  });
});

describe('written text and callable types', () => {
  it.each([
    ['string | undefined', true, true],
    ['string & {brand: true}', true, false],
    ['() => void', false, false],
    ['(() => void) | undefined', false, true],
  ] as const)('%s', (type, text, optional) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'annotations.ts', `type T = ${type};`);
    const [decl] = parsed.sourceFile.statements;
    assert(decl !== undefined && isTypeAliasDeclaration(decl));

    expect(textTyped(decl.type)).toBe(text);
    expect(admitsNone(decl.type)).toBe(optional);
  });
});

describe('database exports', () => {
  it.each([
    ['@arkorlab/reactive-state/db', ['store', 'client'], ['client']],
    ['./other', ['store'], []],
  ] as const)('%s', (module, stores, clients) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'database.ts',
      `import {reactiveDb as open} from '${module}'; export const { db: store, orm: client } = await open(schema);`,
    );

    expect([...databaseExports(parsed.sourceFile, 'store')]).toStrictEqual(stores);
    expect([...databaseClients(parsed.sourceFile, 'store')]).toStrictEqual(clients);
  });
});
