import CounterAccess from '@/reactive/counter-access.reactive';
import CounterServerView from '@/reactive/counter-server-view.reactive';
import Counter from '@/reactive/counter.reactive';

// The home page's reactive part, composed of the components it renders: the counter, what the
// server renders from it, and the owner's box for Bob's access, which renders nothing for anybody
// else.
export default function Home({ id }: { readonly id: string }) {
  return (
    <>
      <div className="grid">
        <Counter id={id} />
        <CounterServerView id={id} />
      </div>
      <CounterAccess id={id} />
    </>
  );
}
