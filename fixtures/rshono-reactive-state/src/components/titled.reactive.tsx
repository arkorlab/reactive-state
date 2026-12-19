import { useTitle } from '@/hooks/use-title';

export default function Titled({ initial }: { readonly initial: string }) {
  'use no memo';
  const [title, setTitle] = useTitle(initial.toUpperCase());
  return (
    <input
      aria-label="Title"
      value={title}
      onChange={(event) => {
        setTitle(event.currentTarget.value);
      }}
    />
  );
}
