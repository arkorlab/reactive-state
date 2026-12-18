import { useState } from 'react';

export default function Profile({
  user,
}: {
  readonly user: { readonly name: string; readonly email: string };
}) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <button
        type="button"
        onClick={() => {
          setOpen(!open);
        }}
      >
        {open ? user.name : 'Who?'}
      </button>
    </section>
  );
}
