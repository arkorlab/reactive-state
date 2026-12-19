import type { ReactNode } from 'react';

import type { ClientPart } from '../program.ts';

/** The complete part received by a registered component or its generated server view. */
export interface ClientPartProps {
  readonly part: ClientPart<ReactNode>;
}

/** Read a reactive child rendered on the server. */
export function slotOf(part: ClientPart<ReactNode>, key: string): ReactNode {
  if (!Object.hasOwn(part.slots, key)) {
    throw new Error(
      `The authority rendered no slot "${key}" for this component: compile the application again.`,
    );
  }
  return part.slots[key];
}
