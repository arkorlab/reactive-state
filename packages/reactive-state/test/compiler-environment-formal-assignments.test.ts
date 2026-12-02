import {
  type Expression,
  isBinaryExpression,
  isIdentifier,
  type Node,
  SyntaxKind,
} from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { environmentFormalWrite } from '../src/compiler/environment-formal-writes.ts';
import { framedWrittenTargets } from '../src/compiler/framed-written-targets.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function assignsSource(root: Node): boolean {
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.EqualsToken) {
      const targets = framedWrittenTargets(node);
      const selected = (target: Expression) =>
        environmentFormalWrite(
          node,
          target,
          (value) => isIdentifier(value) && value.text === 'settings',
        );
      if (targets.some(selected)) return true;
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

describe('writes through local function input fields', () => {
  it.each([
    ['function edit({ item } = { item: settings }) { item.title = 1; } edit();', true],
    ['function edit({ item } = { item: settings }) { item.title = 1; } edit(undefined);', true],
    ['function edit({ item } = { item: settings }) { item.title = 1; } edit({ item: {} });', false],
    ['function edit(item) { (item as Row).title = 1; } edit(settings);', true],
    ['function edit(item) { ({ item } = next); } edit(settings);', false],
    ['function edit(item) { [item] = next; } edit(settings);', false],
    ['function edit(item) { ({ row: item.title } = next); } edit(settings);', true],
  ] as const)('classifies %s', (source, writes) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'settings.ts', source);

    expect(assignsSource(parsed.sourceFile)).toBe(writes);
  });
});
