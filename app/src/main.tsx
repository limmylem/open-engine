import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { saveState, useStore, type Saved } from './store';
import './styles.css';

declare global {
  interface Window {
    claude?: { hot?: { snapshot?(f: () => unknown): void; ready?(f: (d: unknown) => void): void; data?: unknown } };
  }
}

const KEY = 'open-engine.bench.v1';

function fromLocal(): Saved | null {
  try {
    const s = localStorage.getItem(KEY);
    return s ? (JSON.parse(s) as Saved) : null;
  } catch {
    return null;
  }
}

const snapshot = () => (useStore.getState().booted ? saveState() : null);
window.claude?.hot?.snapshot?.(() => snapshot() ?? {});
const persist = () => {
  const s = snapshot();
  if (!s) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage may be unavailable; the bench still works */
  }
};
setInterval(persist, 4000);
document.addEventListener('visibilitychange', persist);

function start(data: unknown) {
  const hot = data && (data as Saved).v === 1 ? (data as Saved) : null;
  createRoot(document.getElementById('root')!).render(<App boot={hot ?? fromLocal()} />);
}

const hot = window.claude?.hot;
if (hot?.ready) hot.ready(start);
else start(hot?.data ?? {});
