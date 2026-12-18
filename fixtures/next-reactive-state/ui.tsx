'use client';

import { type ReactNode, useRef, useState } from 'react';

/**
 * The application's own form controls (`@/ui`), which a compiled component renders in the browser
 * and hands its setters to as they are: `onChange={setTitle}` writes what the control says.
 */

export interface TextInputProps {
  readonly value: string;
  /** Told each change the user makes; told a composition once, as it ends. */
  readonly onChange: (value: string) => void;
  readonly 'aria-label'?: string;
}

/**
 * A text input that a Japanese — or any — input method can compose in. While a composition is under
 * way the input shows it from a draft of its own, and `onChange` is told only once it ends: a value
 * that changed under a composition would end it, and what is half composed — `かn` — is no text
 * anyone wrote, so it is neither written nor shown to anyone else. Outside a composition every change
 * is told at once, and the input shows `value`: what the store shows, which a write it predicts
 * changes in the same event, so the caret stays where it was.
 *
 * A composition's end is told once, whichever order the browser sends its last events in: the last
 * `input` within the composition and `compositionend` after it, or — as Safari does —
 * `compositionend` first, and then an `input` outside the composition with the same text, which is
 * not told again: the store would send it as a write of its own.
 */
export function TextInput({ 'aria-label': label, onChange, value }: TextInputProps): ReactNode {
  const [draft, setDraft] = useState<string | null>(null);
  // What the last composition ended with, until the next change outside one.
  const composed = useRef<string | null>(null);
  return (
    <input
      aria-label={label}
      className="text-input"
      type="text"
      value={draft ?? value}
      onChange={(event) => {
        const next = event.target.value;
        if ((event.nativeEvent as InputEvent).isComposing) {
          setDraft(next);
          return;
        }
        setDraft(null);
        const told = composed.current === next;
        composed.current = null;
        if (!told) {
          onChange(next);
        }
      }}
      onCompositionEnd={(event) => {
        const next = event.currentTarget.value;
        setDraft(null);
        composed.current = next;
        onChange(next);
      }}
      onCompositionStart={(event) => {
        setDraft(event.currentTarget.value);
      }}
    />
  );
}

export interface CheckboxProps {
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly 'aria-label'?: string;
}

/** A checkbox, which tells whether it is checked rather than hand an event on. */
export function Checkbox({
  'aria-label': label,
  checked,
  onCheckedChange,
}: CheckboxProps): ReactNode {
  return (
    <input
      aria-label={label}
      checked={checked}
      type="checkbox"
      onChange={(event) => {
        onCheckedChange(event.target.checked);
      }}
    />
  );
}
