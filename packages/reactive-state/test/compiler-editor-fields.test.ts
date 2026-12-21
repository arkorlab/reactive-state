import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { type Application, application, output, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const TITLE = '<TextInput value={title} onChange={setTitle} />';
const CHECK = '<Checkbox checked={done} onCheckedChange={setDone} />';
const LOCAL = 'const [open, setOpen] = useReactiveState(false);';
const STATUS = "const status = done ? 'Done' : 'Open';";
const PARAGRAPH = '<p>{status}</p>';
const STATES = 'states={part.states}';
const TOGGLE = '<button onClick={() => setOpen(value => !value)}>Details</button>';
const DETAIL = '{open && <p>Editing: {id}</p>}';
const SOURCE = `import { eq } from 'drizzle-orm';
import { useReactiveState } from '@arkorlab/reactive-state';
import { db } from '@/db';
import { todos } from '@/schema';
import { TextInput, Checkbox } from '@/ui';
export default function Editor({ id }: { id: string }) {
  const row = db.todos.where(eq(todos.id, id));
  const [title, setTitle] = useReactiveState(row.title);
  const [done, setDone] = useReactiveState(row.completed);
  ${LOCAL}
  ${STATUS}
  return <section>
    ${TITLE}
    ${CHECK}
    ${PARAGRAPH}
    ${TOGGLE}
    ${DETAIL}
  </section>;
}`;

const REJECTED = {
  shared: variant(SOURCE, TOGGLE, '<button onClick={() => setOpen(!done)}>Details</button>'),
  captured: variant(
    SOURCE,
    CHECK,
    '<Checkbox checked={done} onCheckedChange={() => setDone(!open)} />',
  ),
  alias: variant(SOURCE, STATUS, "const status = title || 'Open';"),
  skipped: variant(SOURCE, DETAIL, '{open && <p>{Date.now()} {id}</p>}'),
  input: variant(SOURCE, DETAIL, '{open && <p><input value={id} readOnly /></p>}'),
  value: variant(SOURCE, TOGGLE, TOGGLE.replace('<button ', '<button value={open ? "1" : "0"} ')),
  directive: variant(SOURCE, STATUS, `// @ts-ignore\n  ${STATUS}`),
  scalar: variant(SOURCE, 'id: string', 'id: string | undefined'),
  attr: variant(SOURCE, TITLE, TITLE.replace('<TextInput ', '<TextInput key={title} ')),
};

describe('a pair of controlled fields beside a local disclosure', () => {
  const { apps, compile } = compilerApplications();

  let app: Application;
  let compiled: ReturnType<typeof compile>;

  beforeAll(async () => {
    app = await application({
      ...Object.fromEntries(
        Object.entries(REJECTED).map(([name, code]) => [`components/${name}.reactive.tsx`, code]),
      ),
      'components/args.reactive.tsx': variant(
        SOURCE,
        'eq(todos.id, id)',
        'eq(todos.id, (function () { return String(arguments.length); })())',
      ),
      'components/occupied.reactive.tsx': SOURCE,
      'components/editor.reactive.tsx': SOURCE,
      'components/names.reactive.tsx': variant(
        SOURCE,
        'function Editor(',
        'function EditorFields(',
      ),
    });
    apps.push(app);
    await mkdir(path.join(app.out, 'components'), { recursive: true });
    await writeFile(path.join(app.out, 'components/occupied.view.tsx'), 'export default 1;');
    compiled = compile(app);
  });

  it('moves the two bound hooks and derived status together under an owner accepting both inputs', () => {
    const [owner, child] = output(compiled, app, 'components/editor.client.tsx').split(
      'function EditorFields(',
      2,
    );

    expect(compiled.refusals).toStrictEqual([]);

    for (const expected of [
      "export default function Editor(clientInput: ClientPartProps | { readonly props: ClientPartProps['part']['props']; readonly states: ClientPartProps['part']['states'] })",
      "const part = 'part' in clientInput ? clientInput.part : clientInput;",
      LOCAL,
    ]) {
      expect(owner).toContain(expected);
    }

    expect(owner).toContain(
      `<section><EditorFields ${STATES} toggle={${TOGGLE}} detail=${DETAIL} /></section>`,
    );
    expect(owner).not.toContain('stateOf<States');
    expect(child).toContain(
      'const [title, setTitle] = useReactiveState(stateOf<States["title"]>(part, "title"));\n  const [done, setDone] = useReactiveState(stateOf<States["done"]>(part, "done"));',
    );
    expect(child).toContain(STATUS);
    expect(child).toContain(
      [TITLE, CHECK, PARAGRAPH, '{part.toggle}', '{part.detail}'].join('\n    '),
    );
    expect(compiled.outputs.has(path.join(app.out, 'components/editor.view.tsx'))).toBe(false);
  });

  it('keeps a source declaration with the private component name', () => {
    expect(output(compiled, app, 'components/names.client.tsx')).toContain(
      'function EditorFields$2(',
    );
  });

  it('keeps the previous owner for shared reads, observable parent work and other field shapes', () => {
    const elements = output(compiled, app, 'elements.ts');
    for (const name of Object.keys(REJECTED)) {
      expect(elements).not.toContain(`"components/${name}": state$`);
      expect(output(compiled, app, `components/${name}.client.tsx`)).not.toContain(
        'function EditorFields(',
      );
    }
  });

  it('registers the generated editor for both maps and keeps the full input on a collision or argument read', () => {
    const elements = output(compiled, app, 'elements.ts');
    const propsStateClients = elements.split('propsStateClients: {', 2)[1]?.split('}', 1)[0];

    expect(elements).toContain(
      "import client$components$editor from './components/editor.client';",
    );
    expect(elements).toContain(
      "import state$components$editor from './components/editor.client.tsx';",
    );
    expect(propsStateClients).toContain('"components/editor": state$components$editor,');

    for (const name of ['occupied', 'args']) {
      expect(elements).not.toContain(`"components/${name}": state$`);
      expect(output(compiled, app, `components/${name}.client.tsx`)).toContain(
        'Editor({ part }: ClientPartProps)',
      );
    }

    expect(output(compiled, app, 'components/occupied.client.tsx')).not.toContain(
      'function EditorFields(',
    );
    expect(output(compiled, app, 'components/args.client.tsx')).toContain('function EditorFields(');
  });
});
