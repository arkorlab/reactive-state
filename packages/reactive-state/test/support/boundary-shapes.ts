/**
 * Components a person would write of `count` alike parts, whose boundary a compile draws in a time
 * that grows with what they hold: for `compiler-boundary-budget.test.ts` to count what the generic
 * planner asks of each at two sizes. Each is the files it adds to the fixture's application, by
 * their paths in `src`, its component's at `components/shape.reactive.tsx`.
 */

/** The files of a shape, by their paths in `src`. */
export type ShapeFiles = Readonly<Record<string, string>>;

/** Where each shape's component is written. */
const FILE = 'components/shape.reactive.tsx';

/** The text `part` writes of each place of `count`, a line of each. */
function each(count: number, part: (at: string) => string): string {
  return Array.from({ length: count }, (_, at) => part(String(at))).join('\n');
}

/** The module of the widgets a shape renders: an icon, and a switch that answers its changes. */
const WIDGETS = [
  "'use client';",
  'export function Icon({ name }: { name: string }) { return <i className={name} />; }',
  'export function Switch({ on, change }: { on: boolean; change: (on: boolean) => void }) {',
  '  return <input type="checkbox" checked={on} onChange={() => change(!on)} />;',
  '}',
].join('\n');

/** A heading above `count` read-only columns of one row, each a subscription, and a disclosure. */
export function detail(count: number, schema: string): ShapeFiles {
  const table = [
    "export const sheets = sqliteTable('sheets', {",
    '  id: text().primaryKey(),',
    each(count, (at) => `  c${at}: text().notNull(),`),
    '});',
  ].join('\n');
  const text = [
    "import { eq } from 'drizzle-orm';",
    "import { useReactiveState } from '@arkorlab/reactive-state';",
    "import { db } from '@/db';",
    "import { sheets } from '@/schema';",
    'export default function Detail({ id }: { id: string }) {',
    '  const sheet = db.sheets.where(eq(sheets.id, id));',
    each(count, (at) => `  const [c${at}] = useReactiveState(sheet.c${at});`),
    '  const [open, setOpen] = useReactiveState(false);',
    '  return <section><h2>Details</h2>',
    each(count, (at) => `    <div><dt>Column ${at}</dt><dd>{c${at}}</dd></div>`),
    '    <button onClick={() => setOpen(!open)}>{open ? "Less" : "More"}</button>',
    '  </section>;',
    '}',
  ].join('\n');
  return { [FILE]: text, 'schema.ts': `${schema}\n${table}\n` };
}

/** `count` rows of an icon, text and a switch, each of a state of its own. */
export function settings(count: number): ShapeFiles {
  const text = [
    "import { useState } from 'react';",
    "import { Icon, Switch } from '@/widgets';",
    'export default function Settings() {',
    each(count, (at) => `  const [on${at}, change${at}] = useState(false);`),
    '  return <section>',
    each(count, (at) => {
      const label = `<Icon name="i${at}" /><span>Setting ${at}</span>`;
      return `    <div>${label}<Switch on={on${at}} change={change${at}} /></div>`;
    }),
    '  </section>;',
    '}',
  ].join('\n');
  return { [FILE]: text, 'widgets.tsx': WIDGETS };
}

/** Five states beside `count` rows of an icon and text. */
export function markup(count: number): ShapeFiles {
  const states = 5;
  const text = [
    "import { useState } from 'react';",
    "import { Icon } from '@/widgets';",
    'export default function Markup() {',
    each(states, (at) => `  const [n${at}, set${at}] = useState(0);`),
    '  return <section>',
    each(states, (at) => `    <button onClick={() => set${at}(n${at} + 1)}>{n${at}}</button>`),
    '    <ul>',
    each(count, (at) => `      <li><Icon name="i${at}" /><span>Row ${at}</span></li>`),
    '    </ul>',
    '  </section>;',
    '}',
  ].join('\n');
  return { [FILE]: text, 'widgets.tsx': WIDGETS };
}

/**
 * `count` buttons, each of a state of its own, in a section: one whose class is the component's
 * prop where `toned`, which a client renders whole, and no cut is of less.
 */
export function toggles(count: number, toned = false): ShapeFiles {
  const text = [
    "import { useState } from 'react';",
    toned
      ? 'export default function Toggles({ tone }: { tone: string }) {'
      : 'export default function Toggles() {',
    each(count, (at) => `  const [on${at}, set${at}] = useState(false);`),
    toned ? '  return <section className={tone}>' : '  return <section>',
    each(
      count,
      (at) => `    <button onClick={() => set${at}(!on${at})}>{on${at} ? "On" : "Off"}</button>`,
    ),
    '  </section>;',
    '}',
  ].join('\n');
  return { [FILE]: text };
}

/**
 * `count` buttons, each of a state of its own and showing the next's: the runs that own them grow
 * into one, a state at a time.
 */
export function chain(count: number): ShapeFiles {
  const text = [
    "import { useState } from 'react';",
    'export default function Chain() {',
    each(count, (at) => `  const [n${at}, set${at}] = useState(0);`),
    '  return <section>',
    each(count, (at) => {
      const next = Math.min(Number(at) + 1, count - 1);
      return `    <button onClick={() => set${at}(n${at} + 1)}>{n${String(next)}}</button>`;
    }),
    '  </section>;',
    '}',
  ].join('\n');
  return { [FILE]: text };
}
