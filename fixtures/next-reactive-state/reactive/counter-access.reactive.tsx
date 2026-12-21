import { useReactiveState } from '@arkorlab/reactive-state';
import { eq } from 'drizzle-orm';

import { requireUser } from '@/auth';
import { db } from '@/db';
import { assertOwnsCounter } from '@/permissions';
import { editors } from '@/schema';
import { Checkbox } from '@/ui';

// The counter's owner deciding whether Bob may edit it: a compiled component like any other, whose
// checkbox writes the `editors` row the counter's own scope reads — so Bob's open page loses
// its access as the box is cleared. Anyone but the owner is refused, and the page renders nothing.
export default async function CounterAccess({ id }: { readonly id: string }) {
  const user = await requireUser();
  await assertOwnsCounter(user, id);

  const [bob, setBob] = useReactiveState(db.editors.where(eq(editors.id, `counters-${id}`)).bob);

  return (
    <label className="access" data-testid="bob-access">
      <Checkbox checked={bob} onCheckedChange={setBob} />
      Bob may edit this counter
    </label>
  );
}
