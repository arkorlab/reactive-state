import { useState } from 'react';

export default async function Counter({
  start,
  label,
}: {
  readonly start: number;
  readonly label: string;
}) {
  const doubled = await Promise.resolve(start * 2);
  const [count, setCount] = useState(doubled);
  return (
    <section>
      <h2>{label}</h2>
      <button
        type="button"
        onClick={() => {
          setCount((current) => current + 1);
        }}
      >
        Count {count}
      </button>
    </section>
  );
}
