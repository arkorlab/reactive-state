// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TextInput } from '../../../fixtures/next-project-todo/src/ui.tsx';

/**
 * The target application's text input (`@/ui`), which its compiled TodoEditor hands its title's setter to,
 * as browsers compose in it (T16): what an input method is still composing is no change, and what
 * the composition ends with is one, told once in either order a browser sends a composition's last
 * events in. The fixture has no suite of its own beside its end-to-end run, which composes in
 * Chromium alone; a frame that changes the value meanwhile is `react.test.tsx`'s.
 */

/** The input, controlled as a store controls it: the value it was last told, at once. */
function Controlled({ told }: { readonly told: (value: string) => void }): ReactNode {
  const [value, setValue] = useState('Buy');
  return (
    <TextInput
      aria-label="Title"
      value={value}
      onChange={(next) => {
        told(next);
        setValue(next);
      }}
    />
  );
}

/** The text the browser's editing leaves in the input, past what React tracks of it. */
function leave(field: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
}

function edit(field: HTMLInputElement, value: string, isComposing: boolean): void {
  leave(field, value);
  fireEvent.input(field, { isComposing });
}

/** The input, with `かn` composed after its `Buy` and nothing told yet. */
function composing(told: (value: string) => void): HTMLInputElement {
  render(<Controlled told={told} />);
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Title' });
  fireEvent.compositionStart(field);
  edit(field, 'Buyか', true);
  edit(field, 'Buyかn', true);
  return field;
}

describe('the fixture’s text input', () => {
  afterEach(cleanup);

  it('tells nothing while a composition is under way, and shows what is composed', () => {
    const told = vi.fn<(value: string) => void>();

    const field = composing(told);

    expect(told).not.toHaveBeenCalled();
    expect(field.value).toBe('Buyかn');
  });

  it('tells a composition once, as it ends, when its last `input` comes before `compositionend`', () => {
    const told = vi.fn<(value: string) => void>();
    const field = composing(told);

    edit(field, 'Buyかな', true);
    fireEvent.compositionEnd(field);
    edit(field, 'Buyかな!', false);

    expect(told.mock.calls).toStrictEqual([['Buyかな'], ['Buyかな!']]);
  });

  it('tells a composition once when an `input` outside it comes after `compositionend`, as Safari sends them', () => {
    const told = vi.fn<(value: string) => void>();
    const field = composing(told);

    leave(field, 'Buyかな');
    fireEvent.compositionEnd(field);
    edit(field, 'Buyかな', false);
    edit(field, 'Buyかな!', false);

    expect(told.mock.calls).toStrictEqual([['Buyかな'], ['Buyかな!']]);
    expect(field.value).toBe('Buyかな!');
  });
});
