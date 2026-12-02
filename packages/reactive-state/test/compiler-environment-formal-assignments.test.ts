import { isBinaryExpression, isIdentifier, type Node, SyntaxKind } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { environmentFormalWrite } from '../src/compiler/environment-formal-writes.ts';
import { framedWrittenTargets } from '../src/compiler/framed-written-targets.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function assignsSource(root: Node): boolean {
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.EqualsToken) {
      const targets = framedWrittenTargets(node);
      const writes = targets.some((target) => {
        return environmentFormalWrite(
          node,
          target,
          (value) => isIdentifier(value) && value.text === 'settings',
        );
      });
      if (writes) return true;
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

describe('writes through local function input fields', () => {
  it.each([
    ['function edit(a, b, item) { item.title = 1; } edit(...[0, 0, settings]);', true],
    [
      'function edit(a, b, { item }) { item.title = 1; } edit(...[0, 0, { item: settings }]);',
      true,
    ],
    [
      'function edit(a, b, { item } = { item: settings }) { item.title = 1; } edit(...[0, 0]);',
      true,
    ],
    [
      'function edit(a, b, { item }) { item.title = 1; } edit(...[0, settings, { item: {} }]);',
      false,
    ],
    ['function edit({ item } = { item: settings }) { item.title = 1; } edit();', true],
    ['function edit({ item } = { item: settings }) { item.title = 1; } edit(undefined);', true],
    ['function edit({ item } = { item: settings }) { item.title = 1; } edit({ item: {} });', false],
    ['function edit(item) { (item as Row).title = 1; } edit(settings);', true],
    ['function edit(item) { ({ item } = next); } edit(settings);', false],
    ['function edit(item) { [item] = next; } edit(settings);', false],
    ['function edit(item) { ({ row: item.title } = next); } edit(settings);', true],
    [
      'function edit(items, index) { items[index].title = 1; } edit([{}, settings], position);',
      true,
    ],
    [
      'function edit(view, index) { view.rows[index].item.title = 1; } edit({ rows: [{ item: settings }] }, position);',
      true,
    ],
    [
      'function edit(view, section, index) { view[section][index].item.title = 1; } edit({ rows: [{ item: settings }] }, group, position);',
      true,
    ],
    [
      'function edit(items, index) { items[index].item.title = 1; } edit([{ item: {}, other: settings }], position);',
      false,
    ],
    [
      'function edit(view, index) { view.rows[index].item.title = 1; } function forward(payload) { edit({ ...payload }, position); } forward({ rows: [{ item: settings }] });',
      true,
    ],
    [
      'function edit(view, index) { view.rows[index].item.title = 1; } function forward(payload) { edit({ rows: [payload] }, position); } forward({ item: settings });',
      true,
    ],
    [
      'function edit(view, index) { view.rows[index].item.title = 1; } function forward(payload) { edit({ ...payload }, position); } forward({ rows: [{ item: {}, other: settings }] });',
      false,
    ],
  ] as const)('classifies %s', (source, writes) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'settings.ts', source);

    expect(assignsSource(parsed.sourceFile)).toBe(writes);
  });
});
