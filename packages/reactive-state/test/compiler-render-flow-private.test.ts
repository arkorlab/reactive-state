import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { subscribeOrder } from '../src/compiler/boundary-legality-order.ts';
import { readingOf } from '../src/compiler/boundary-legality-reading.ts';
import { choosePlansWith } from '../src/compiler/boundary-printing.ts';
import { compileApp } from '../src/compiler/index.ts';
import type { PlanMeasures } from '../src/compiler/plan-boundary-measures.ts';
import { boundaryCandidates, genericVerdict } from '../src/compiler/plan-boundary.ts';
import { output, removed, source } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';

const PACKAGE = path.resolve(import.meta.dirname, '..');
const COUNTER = '<button onClick={() => setCount(count + 1)}>{count}</button>';

/** Exercise private units independently of whether Flight admits a server view. */
async function planned(body: string, authority: boolean) {
  const app = await noAuthorityApp(PACKAGE, {
    'card.reactive.tsx': [
      "import { useState } from 'react';",
      'export default function Card() {',
      'const [open, setOpen] = useState(false);',
      'const [count, setCount] = useState(0);',
      body,
      '}',
    ].join('\n'),
  });
  let measured: PlanMeasures | undefined;
  choosePlansWith(({ input, build }, today) => {
    const choice = genericVerdict(input, { ...build, writesView: false }, today);
    if (choice === undefined || choice.refused.length > 0) return today;
    measured = choice.measures;
    return choice.plan;
  });
  try {
    const result = compileApp({ authority, srcDir: app.src, outDir: app.out, appDir: app.appDir });

    expect(result.refusals).toStrictEqual([]);

    return { client: output(result, app, 'card.client.tsx'), measured };
  } finally {
    choosePlansWith(undefined);
    await removed(app);
  }
}

function panel(label: string, content = COUNTER): string {
  return `<section><button onClick={() => setOpen(!open)}>${label}</button>${content}</section>`;
}

function joined(expression: string): string {
  return [`if (open) { const seen = ${expression}; }`, `return ${panel('Toggle')};`].join('\n');
}

describe('subscription order across render exits', () => {
  it.for([true, false])(
    'reads mounted siblings in JSX order with the guard declared first %s',
    async (first) => {
      const guard =
        'const [open, setOpen] = useReactiveState(db.todos.where(eq(todos.id, id)).completed);';
      const sibling =
        'const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, other)).title);';
      const rename = '<button onClick={() => setTitle("new")}>Rename</button>';
      const app = await noAuthorityApp(PACKAGE, {
        'db.ts': await source('db.ts'),
        'schema.ts': await source('schema.ts'),
        'editor.reactive.tsx': [
          "import { eq } from 'drizzle-orm';",
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          "import { db } from '@/db';",
          "import { todos } from '@/schema';",
          'export default function Editor({ id, other }: { id: string; other: string }) {',
          ...(first ? [guard, sibling] : [sibling, guard]),
          `if (open) return ${panel('Close', rename)};`,
          `return ${panel('Open', rename)};`,
          '}',
        ].join('\n'),
      });
      const orders = new Map<string, readonly string[]>();
      let violations: string[] = [];
      choosePlansWith(({ input, build }, today) => {
        const { component, sides } = input;
        const context = { ...build, component, sides, packageReact: input.packageReact() };
        for (const candidate of boundaryCandidates(input, build)) {
          orders.set(candidate.kind, subscribeOrder(readingOf(candidate.plan, context)));
          if (candidate.kind === 'finest')
            violations = candidate.violations.map(({ check }) => check);
        }
        return today;
      });
      try {
        const result = compileApp({ srcDir: app.src, outDir: app.out, appDir: app.appDir });

        expect(result.refusals).toStrictEqual([]);
        expect(orders.get('default')).toStrictEqual(first ? ['open', 'title'] : ['title', 'open']);
        expect(orders.get('finest')).toStrictEqual(['open', 'title']);
        expect(violations).toStrictEqual(first ? [] : ['subscriptions']);
      } finally {
        choosePlansWith(undefined);
        await removed(app);
      }
    },
  );
});

describe('a private state owner across render exits', () => {
  it.for([true, false])(
    'mounts one counter at both returns with authority %s',
    async (authority) => {
      const { client, measured } = await planned(
        `if (open) return ${panel('Close')};\nreturn ${panel('Open')};`,
        authority,
      );

      expect(client.match(/<ClientRegion\b/gu)).toHaveLength(2);
      expect(client.match(/function ClientRegion\b/gu)).toHaveLength(1);
      expect(client.split(COUNTER)).toHaveLength(2);
      expect(measured).toMatchObject({ extent: [3, 1], renders: [2, 1], jsx: 5 });
    },
  );

  it('counts eager element props where the parent passes them at each return', async () => {
    const button = COUNTER.replace('{count}', '<b>Counter</b>{count}');
    const { client, measured } = await planned(
      `if (open) return ${panel('Close', button)};\nreturn ${panel('Open', button)};`,
      true,
    );

    expect(client.match(/<b>Counter<\/b>/gu)).toHaveLength(2);
    expect(measured).toMatchObject({
      extent: [4, 1],
      jsx: 7,
      text: 'CloseOpenCounterCounter'.length,
    });
  });

  it('can skip inert declarations at a join, but preserves calls in a skipped arm', async () => {
    const inert = await planned(joined('0'), true);
    const call = await planned(joined('Boolean(open)'), true);

    expect(inert.client).toContain('function ClientRegion');
    expect(inert.measured).toMatchObject({ extent: [3, 1], renders: [2, 1], jsx: 3 });
    expect(call.client).not.toContain('function ClientRegion');
  });

  it.for([
    { why: 'the guard reads the count', guard: 'count', other: panel('Open') },
    { why: 'a later exit also reads the count', guard: 'open', other: panel('{count}') },
    { why: 'the guard calls code', guard: 'Boolean(open)', other: panel('Open') },
    { why: 'a later exit omits the counter', guard: 'open', other: panel('Open', '') },
    { why: 'a later exit omits the panel', guard: 'open', other: 'null' },
    {
      why: 'the parent key changes',
      guard: 'open',
      other: panel('Open').replace('<section>', '<section key="other">'),
    },
  ])('keeps the counter with the control flow if $why', async ({ guard, other }) => {
    const { client } = await planned(
      `if (${guard}) return ${panel('Close')};\nreturn ${other};`,
      true,
    );

    expect(client).not.toContain('function ClientRegion');
  });
});
