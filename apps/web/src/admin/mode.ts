/**
 * Real bookings, or the ones made with test keys: one choice for the dashboard and every sales page, kept until the page
 * is loaded again. Before anybody chose, real ones are shown as soon as there is one.
 */
import { useEffect, useState } from 'preact/hooks';
import { get } from './api';

export type Mode = 'live' | 'test';
export interface Counts { live: number; test: number }
let picked: Mode | undefined, counts: Counts | undefined;
const first = (n: Counts): Mode => (n.live || !n.test ? 'live' : 'test');

export const pickedMode = () => picked;
export const pickMode = (m: Mode) => { picked = m; };

/** `mode` is empty for the moment it takes to ask the server which bookings there are. */
export function useMode(asked?: string | null): [mode: Mode | undefined, set: (m: Mode) => void, n: Counts | undefined] {
  const [mode, set] = useState<Mode | undefined>(() => { if (asked === 'test' || asked === 'live') picked = asked; return picked ?? (counts && first(counts)); });
  const [n, setN] = useState(counts);
  useEffect(() => { get('/sales/modes').then((r) => { counts = r; setN(r); set((m) => m ?? first(r)); }, () => set((m) => m ?? 'live')); }, []);
  return [mode, (m) => { picked = m; set(m); }, n];
}
