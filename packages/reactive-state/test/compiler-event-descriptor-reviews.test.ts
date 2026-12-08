import {
  type Node,
  isCallExpression,
  isPropertyAccessExpression,
  SyntaxKind,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { constructorDescriptorInputs } from '../src/compiler/event-constructor-descriptors.ts';
import { thenableThisSources } from '../src/compiler/event-thenable-this.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function sourceNodes(source: Node): readonly Node[] {
  const nodes: Node[] = [source];
  for (const item of nodes) {
    item.forEachChild((child) => {
      nodes.push(child);
    });
  }
  return nodes;
}

describe('descriptor sources of constructed fields', () => {
  it.each([
    ['opaque map by name', 'maps()', 'item', ['maps()']],
    ['opaque map by runtime key', 'maps()', undefined, ['maps()']],
    ['spread opaque map', '{...maps()}', undefined, ['maps()']],
    ['opaque map spread by name', '{...maps()}', 'item', ['maps()']],
    ['selected map field named value', '{value:{value:source}}', 'value', ['source']],
    [
      'listed and unlisted map fields',
      '{item:{value:source},...maps()}',
      undefined,
      ['maps()', 'source'],
    ],
    ['named data', '{item:{value:source},other:{value:other}}', 'item', ['source']],
    ['known missing field', '{other:{value:source}}', 'item', []],
    ['unknown field of an empty map', '{}', undefined, []],
    ['ordinary getter', '{item:{get(){return source}}}', 'item', ['source']],
    ['async getter callable', '{item:{async get(){return source}}}', 'item', []],
    ['async getter through runtime key', '{item:{get:async()=>source}}', undefined, []],
  ] as const)('%s', (_name, map, key, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `class Box{constructor(){Object.defineProperties(this,${map});}}`,
    );
    const call = sourceNodes(parsed.sourceFile).find(
      (node) => isCallExpression(node) && node.expression.getText() === 'Object.defineProperties',
    );
    assert(call !== undefined && isCallExpression(call));

    expect([
      ...new Set(constructorDescriptorInputs(call, [key]).map((source) => source.getText())),
    ]).toStrictEqual(expected);
  });
});

describe('receiver of a source then method', () => {
  it.each([
    ['method', '({x:source,then(){return this.x}})', ['source']],
    ['function member', '({x:source,then:function(){return this.x}})', ['source']],
    ['parenthesized function', '({x:source,then:(function(){return this.x})})', ['source']],
    ['nested arrow', '({x:source,then(){return ()=>this.x}})', ['source']],
    ['then getter', '({x:source,get then(){return ()=>this.x}})', ['source']],
    ['class then method', 'class Box{x=source;then(){return this.x}}', ['source']],
    ['arrow member', '({x:source,then:()=>this.x})', []],
    ['nested regular function', '({x:source,then(){return function(){return this.x}}})', []],
    ['nested unrelated method', '({x:source,then(){return {run(){return this.x}}}})', []],
    [
      'nested arrow uses outer then',
      '({x:outer,then(){return {x:inner,then:()=>this.x}}})',
      ['outer'],
    ],
    [
      'class nested regular function',
      'class Box{x=source;then(){return function(){return this.x}}}',
      [],
    ],
  ] as const)('%s', (_name, code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'then-receiver.ts', code);
    const access = sourceNodes(parsed.sourceFile).find(
      (node) => isPropertyAccessExpression(node) && node.expression.kind === SyntaxKind.ThisKeyword,
    );
    assert(access !== undefined && isPropertyAccessExpression(access));

    expect([
      ...new Set(thenableThisSources(access).map((source) => source.getText())),
    ]).toStrictEqual(expected);
  });
});
