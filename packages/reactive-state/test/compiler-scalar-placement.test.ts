import { describe, expect, it } from 'vitest';

import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const DRAFT = 'const [open] = useState(false);';

function editor(...statements: readonly string[]): string {
  return [
    "import { eq } from 'drizzle-orm';",
    "import { useState } from 'react';",
    "import { useReactiveState } from '@arkorlab/reactive-state';",
    "import { db } from '@/db';",
    "import { todos } from '@/schema';",
    'export default function Editor({id, mode, compact}: {id: string; mode: string; compact: boolean}) {',
    ...statements,
    '}',
  ].join('\n');
}

describe('placement of annotated and compared scalars', () => {
  const { apps, compile } = compilerApplications();

  it('preserves primitive annotations and uses a named number as a field updater capture', async () => {
    const flag = 'const full: boolean = !compact;';
    const label = 'const label: string = full ? "Full" : "Short";';
    const amount = 'const amount: number = full ? 2 : 1;';
    const step = 'const step: number = open ? amount : 0;';
    const caption = 'const caption: string = open ? label : "Closed";';
    const app = await application({
      'components/card.reactive.tsx': editor(
        'const row = db.todos.where(eq(todos.id, id));',
        flag,
        label,
        amount,
        DRAFT,
        'const [estimate,setEstimate] = useReactiveState(row.estimate);',
        step,
        caption,
        'return <button onClick={() => setEstimate(current => current + step)}>{caption}{estimate}</button>;',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/card.client.tsx');
    const authority = output(compiled, app, 'components/card.authority.mts');
    for (const declaration of [flag, label, amount, step, caption]) {
      expect(client).toContain(declaration);
      expect(authority).not.toContain(declaration);
    }

    expect(client).toContain('setEstimate.compiled(');
    expect(authority).toContain('{ step }: { step: number }');
    expect(authority).toContain('props: { compact: !!compact }');
  });

  it('compares literals in either position using only the prop observations already available', async () => {
    const match = 'const match = ("fast") === (compact ? mode : "slow");';
    const opposite = 'const opposite = mode !== ("slow");';
    const coerced = 'const coerced = (!compact) === true;';
    const label = 'const label = compact ? "Ready" : "Busy";';
    const comparison = 'label === "Ready"';
    const named = `const ready = ${comparison};`;
    const typed = 'const label: string = compact ? "Ready" : "Busy";';
    const app = await application({
      'components/matches.reactive.tsx': editor(
        match,
        opposite,
        coerced,
        DRAFT,
        'return <p data-mode={mode}>{open && match && opposite && coerced ? "Run" : "Wait"}</p>;',
      ),
      'components/named.reactive.tsx': editor(
        label,
        DRAFT,
        named,
        'return <p>{open && ready ? "Run" : "Wait"}</p>;',
      ),
      'components/inline.reactive.tsx': editor(
        label,
        DRAFT,
        `return <p>{open && ${comparison} ? "Run" : "Wait"}</p>;`,
      ),
      'components/initializer.reactive.tsx': editor(
        typed,
        'const [draft] = useState(label);',
        'return <p>{draft}</p>;',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const authority = output(compiled, app, 'components/matches.authority.mts');
    const client = output(compiled, app, 'components/matches.client.tsx');

    expect(authority).toContain('props: { mode, compact: !!compact }');

    for (const declaration of [match, opposite, coerced]) expect(client).toContain(declaration);

    for (const file of ['named', 'inline']) {
      expect(output(compiled, app, `components/${file}.authority.mts`)).toContain(
        'props: { compact: !!compact }',
      );
      expect(output(compiled, app, `components/${file}.client.tsx`)).toContain(comparison);
    }

    expect(output(compiled, app, 'components/named.client.tsx')).toContain(named);
    expect(output(compiled, app, 'components/initializer.authority.mts')).toContain(
      'props: { compact }',
    );
    expect(output(compiled, app, 'components/initializer.client.tsx')).toContain(typed);
  });

  it('compares earlier state values in display expressions and preserves literal union captures', async () => {
    const row = 'const row = db.todos.where(eq(todos.id, id));';
    const draft = 'const [draft] = useState("");';
    const saved = 'const [saved, setSaved] = useReactiveState(row.title);';
    const label = 'const label: "Save" | "Save changes" = compact ? "Save" : "Save changes";';
    const caption =
      'const caption: "Save" | "Save changes" | "Saved" = (draft) !== saved ? label : "Saved";';
    const button =
      'return <button onClick={() => setSaved(current => current + caption)}>{caption}</button>;';
    const equal = 'const equal = saved === (draft);';
    const namedCaption = 'const caption = equal ? "Saved" : label;';
    const app = await application({
      'components/editor.reactive.tsx': editor(row, label, draft, saved, caption, button),
      'components/manual.reactive.tsx': editor(row, draft, saved, label, caption, button),
      'components/named.reactive.tsx': editor(
        row,
        'const label = compact ? "Save" : "Save changes";',
        draft,
        saved,
        equal,
        namedCaption,
        'return <p>{caption}</p>;',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const name of ['editor', 'manual']) {
      const client = output(compiled, app, `components/${name}.client.tsx`);
      const authority = output(compiled, app, `components/${name}.authority.mts`);

      expect(client).toContain(label);
      expect(client).toContain(caption);
      expect(client).toContain('setSaved.compiled(');
      expect(authority).toContain('{ caption }: { caption: "Save" | "Save changes" | "Saved" }');
      expect(authority).toContain(
        name === 'editor' ? 'props: { compact: !!compact }' : 'props: { compact }',
      );
    }

    const named = output(compiled, app, 'components/named.client.tsx');

    for (const declaration of [equal, namedCaption]) expect(named).toContain(declaration);

    expect(output(compiled, app, 'components/named.authority.mts')).toContain(
      'props: { compact: !!compact }',
    );
  });

  it('compares state aliases and independently forwarded props, preserving the numeric capture type', async () => {
    const row = 'const row = db.todos.where(eq(todos.id, id));';
    const step = 'const step: 1 | 2 = compact ? 1 : 2;';
    const draft = 'const [draft] = useState(mode);';
    const saved = 'const [saved, setSaved] = useReactiveState(row.estimate);';
    const previous = 'const previous = saved;';
    const alias = 'const alias = previous;';
    const equal = 'const equal = alias === baseline;';
    const changed = 'const changed = mode !== draft;';
    const amount = 'const amount: 0 | 1 | 2 = equal && changed ? step : 0;';
    const button =
      'return <button onClick={() => setSaved(current => current + amount)}>{amount}</button>;';
    const propLabel = 'const label = compact ? "Clear" : "Reset";';
    const caption = 'const caption = draft !== mode ? label : "";';
    const app = await application({
      'components/editor.reactive.tsx': editor(
        row,
        step,
        draft,
        'const [baseline] = useState(0);',
        saved,
        previous,
        alias,
        equal,
        changed,
        amount,
        button,
      ),
      'components/attribute.reactive.tsx': editor(
        propLabel,
        'const [draft] = useState("");',
        caption,
        'return <p data-mode={mode}>{caption}</p>;',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const authority = output(compiled, app, 'components/editor.authority.mts');
    const client = output(compiled, app, 'components/editor.client.tsx');
    for (const statement of [step, draft, previous, alias, equal, changed, amount]) {
      expect(client).toContain(statement);
      expect(authority).not.toContain(statement);
    }

    expect(client).toContain('setSaved.compiled(');
    expect(authority).toContain('{ amount }: { amount: 0 | 1 | 2 }');
    expect(authority).toContain('props: { mode, compact: !!compact }');
    expect(output(compiled, app, 'components/attribute.authority.mts')).toContain(
      'props: { mode, compact: !!compact }',
    );
    expect(output(compiled, app, 'components/attribute.client.tsx')).toContain(caption);
  });

  it('keeps negative numeric literals in comparisons and in the declared updater capture', async () => {
    const step = 'const step: -1 | 1 = compact ? -1 : 1;';
    const decrement = 'const decrement = step === -1;';
    const change = 'const change: -1 | 0 | 1 = (-1) === estimate && decrement ? 0 : step;';
    const app = await application({
      'components/signed.reactive.tsx': editor(
        'const row = db.todos.where(eq(todos.id, id));',
        step,
        DRAFT,
        'const [estimate, setEstimate] = useReactiveState(row.estimate);',
        decrement,
        change,
        'return <button disabled={!open} onClick={() => setEstimate(current => current + change)}>{change}</button>;',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/signed.client.tsx');
    const authority = output(compiled, app, 'components/signed.authority.mts');
    for (const declaration of [step, decrement, change]) expect(client).toContain(declaration);

    expect(client).toContain('setEstimate.compiled(');
    expect(authority).toContain('{ change }: { change: -1 | 0 | 1 }');
    expect(authority).toContain('props: { compact: !!compact }');
  });

  it('keeps unavailable raw values, unresolved types and other comparisons in the positional split', async () => {
    const show = 'return <p>{open && label ? "Run" : "Wait"}</p>;';
    const showProps =
      'return <p data-id={id} data-mode={mode}>{open && label ? "Run" : "Wait"}</p>;';
    const label = 'const label = compact ? "Clear" : "Reset";';
    const draft = 'const [draft] = useState("");';
    const saved = 'const [saved] = useState("");';
    const caption = 'const caption = draft !== saved ? label : "";';
    const showCaption = 'return <p data-mode={mode}>{caption}</p>;';
    const cases = {
      boolean: editor('const label = compact === true;', DRAFT, show),
      text: editor('const label = mode !== "secret";', DRAFT, show),
      query: editor('const label: typeof mode = compact ? "A" : "B";', DRAFT, show),
      union: editor('const label: string | number = compact ? "A" : 0;', DRAFT, show),
      mixedLiterals: editor('const label: "A" | 0 = compact ? "A" : 0;', DRAFT, show),
      privateUnion: editor('const label: "A" | "B" = mode ? "A" : "B";', DRAFT, show),
      unknown: editor('const label: unknown = compact ? "A" : 0;', DRAFT, show),
      names: editor('const label = mode === id;', DRAFT, showProps),
      loose: editor('const label = mode == "fast";', DRAFT, showProps),
      call: editor('const label = mode.trim() === "fast";', DRAFT, showProps),
      negatedProp: editor('const label = -mode;', DRAFT, showProps),
      negatedCall: editor('const label = -Number(mode);', DRAFT, showProps),
      arithmetic: editor('const label = -1 + 2;', DRAFT, showProps),
      bigint: editor('const label = -1n;', DRAFT, showProps),
      negativeZero: editor('const label = -0;', DRAFT, showProps),
      underflow: editor('const label = -1e-400;', DRAFT, showProps),
      overflow: editor('const label = -1e400;', DRAFT, showProps),
      privateProp: editor(
        label,
        draft,
        'const caption = draft !== mode ? label : "";',
        'return <p>{caption}</p>;',
      ),
      twoProps: editor(
        label,
        draft,
        'const caption = id === mode ? label : "";',
        'return <p data-id={id} data-mode={mode}>{caption}</p>;',
      ),
      optionalProp: editor(
        label,
        draft,
        'const caption = draft !== mode ? label : "";',
        showCaption,
      ).replace('mode: string;', 'mode?: string;'),
      writtenProp: editor(
        'mode = "replacement";',
        label,
        draft,
        'const caption = draft !== mode ? label : "";',
        showCaption,
      ),
      computedAlias: editor(
        label,
        draft,
        saved,
        'const previous = saved || draft;',
        'const caption = draft !== previous ? label : "";',
        showCaption,
      ),
      forwardAlias: editor(
        label,
        draft,
        saved,
        'const caption = draft !== previous ? label : "";',
        'const previous = saved;',
        showCaption,
      ),
      setterAlias: editor(
        label,
        'const [draft, setDraft] = useState("");',
        'const alias = setDraft;',
        'const caption = draft !== alias ? label : "";',
        showCaption,
      ),
      privateBoolean: editor(
        label,
        DRAFT,
        'const caption = open === compact ? label : "";',
        showCaption,
      ),
      laterState: editor(label, draft, caption, saved, showCaption),
      stateInput: editor(
        label,
        draft,
        saved,
        caption,
        'const [copy] = useReactiveState(caption);',
        showCaption,
      ),
    };
    const files = Object.fromEntries(
      Object.entries(cases).map(([name, body]) => [`components/${name}.reactive.tsx`, body]),
    );
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(new Set(compiled.refusals.map(({ fileName }) => fileName))).toStrictEqual(
      new Set(Object.keys(files)),
    );

    for (const refusal of compiled.refusals) {
      expect(refusal.reason).toContain('`label` is computed in the server part');
    }
  });
});
