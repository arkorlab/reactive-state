import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const slot = '<Commands projectId="p" id="t" />';
const local =
  '<div><output>{open}</output><button onClick={() => setOpen(!open)}>Toggle</button></div>';

function source(children: string, hook = 'const [open, setOpen] = useState(false);'): string {
  return [
    "import { useLayoutEffect, useState } from 'react';",
    "import Commands from '@/components/todo-commands.reactive';",
    'export default function Panel() {',
    `  ${hook}`,
    `  return <section>${children}</section>;`,
    '}',
  ].join('\n');
}

describe('fixed slots at a dependency boundary', () => {
  const { apps, compile } = compilerApplications();

  it('places the same authorized slot beside an input-free client through fragment groups', async () => {
    const app = await application({
      'before.reactive.tsx': source(`<><>${slot}</></>${local}`),
      'after.reactive.tsx': source(`${local}<>${slot}</>`),
      'fragment.reactive.tsx': source(`${local}<>${slot}</>`)
        .replace('<section>', '<>')
        .replace('</section>', '</>'),
      'attributed.reactive.tsx': source(`${local}<>${slot}</>`).replace(
        '<section>',
        '<section className="wide">',
      ),
      'markup.reactive.tsx': source(`${local}<><p>Caption</p>${slot}</>`),
      'effects.reactive.tsx': source(
        `${local}<>${slot}</>`,
        'const [open, setOpen] = useState(false); const effect = useLayoutEffect(() => {}, []);',
      ),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);
    expect(output(built, app, 'before.view.tsx')).toContain(
      '<section><><>{part.slots["s0"]}</></><Client /></section>',
    );
    expect(output(built, app, 'after.view.tsx')).toContain(
      '<section><Client /><>{part.slots["s0"]}</></section>',
    );

    // The client keeps the host of no attribute; a private unit owns the state its children read.
    const [, children = ''] = /^<div>(.*)<\/div>$/u.exec(local) ?? [];

    for (const name of ['before', 'after']) {
      const client = output(built, app, `${name}.client.tsx`);

      expect(client).toContain('return <div><ClientRegion /></div>;');
      expect(client).toContain(`return <>${children}</>;`);
      expect(client).not.toContain('slotOf');
    }
    for (const name of ['fragment', 'attributed', 'markup', 'effects']) {
      expect(built.outputs.has(path.join(app.out, `${name}.view.tsx`))).toBe(false);
      expect(output(built, app, `${name}.client.tsx`)).toContain('slotOf(part, "s0")');
    }
  });
});
