import { useReactiveState } from '@arkorlab/reactive-state';
import { useState } from 'react';

export default function DisplayPreferences() {
  const [size, setSize] = useState(100);
  const [contrast, setContrast] = useReactiveState(false);
  const [pinned, setPinned] = useReactiveState(false);

  return (
    <main>
      <h1>Display preferences</h1>
      <section>
        <div>
          <button type="button" onClick={() => setSize(size === 100 ? 125 : 100)}>
            Text size {size}%
          </button>
        </div>
        <h2>Contrast</h2>
        <aside>
          <button type="button" aria-pressed={contrast} onClick={() => setContrast(!contrast)}>
            High contrast
          </button>
        </aside>
      </section>
      <h2>Quick access</h2>
      <footer>
        <button type="button" aria-pressed={pinned} onClick={() => setPinned(!pinned)}>
          Pin preferences
        </button>
      </footer>
    </main>
  );
}
