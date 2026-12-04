import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { isElementAccessExpression, isPropertyAccessExpression, type Node } from 'typescript/ast';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { contextualUntrackedAt } from '../src/compiler/cross-event-clock.ts';
import { Modules } from '../src/compiler/modules.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const CLOCK = 'possible imported Event.timeStamp';

describe('imported event clock reads', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'reactive-state-imported-event-'));
    writeFileSync(
      path.join(dir, 'events.ts'),
      `
      const BoundEvent = Event.bind(null, 'ready');
      export const bound = new BoundEvent();
      export default new BoundEvent();
      export const direct = new Event('change');
      const Custom = globalThis.CustomEvent;
      export const custom = new Custom('change');
      export const plain = { timeStamp: 0 };
    `,
    );
    writeFileSync(path.join(dir, 'barrel.ts'), "export { default as forwarded } from './events';");
    writeFileSync(
      path.join(dir, 'shadow.ts'),
      `
      class Event { timeStamp = 1; }
      export default new Event();
    `,
    );
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ["import event from './events'", 'event.timeStamp', [CLOCK]],
    ["import { forwarded as event } from './barrel'", 'event.timeStamp', [CLOCK]],
    ["import { direct as event } from './events'", "event['timeStamp']", [CLOCK]],
    ["import { custom as event } from './events'", 'event.timeStamp', [CLOCK]],
    ["import * as events from './events'", 'events.direct.timeStamp', [CLOCK]],
    ["import { bound as event } from './events'", 'event.timeStamp = 0', []],
    ["import { bound as event } from './events'", "(event['timeStamp'] as number) = 0", []],
    ["import { bound as event } from './events'", 'event.timeStamp += 1', [CLOCK]],
    ["import { bound as event } from './events'", 'event.timeStamp++', [CLOCK]],
    ["import { bound as event } from './events'", 'event.timeStamp = event.timeStamp', [CLOCK]],
    ["import { bound as event } from './events'", 'event.type', []],
    ["import { plain as event } from './events'", 'event.timeStamp', []],
    ["import event from './shadow'", 'event.timeStamp', []],
  ] as const)('%s; %s', (declaration, expression, expected) => {
    using api = openTypeScript();
    using modules = new Modules(api, dir);
    using probe = parseModule(api, path.join(dir, 'read.ts'), `${declaration}; ${expression};`);
    const findings: string[] = [];
    function visit(node: Node): void {
      if (isPropertyAccessExpression(node) || isElementAccessExpression(node)) {
        const reason = contextualUntrackedAt(node, modules);
        if (reason !== undefined) findings.push(reason);
      }
      node.forEachChild(visit);
    }
    visit(probe.sourceFile);

    expect(findings).toStrictEqual(expected);
  });
});
