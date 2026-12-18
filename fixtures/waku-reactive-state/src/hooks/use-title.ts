import { useState } from 'react';

/** A title the page keeps of its own, which starts of `initial`. */
export function useTitle(
  initial: string,
): readonly [string, (next: string | ((value: string) => string)) => void] {
  const [title, setTitle] = useState(initial);
  return [title, setTitle] as const;
}
