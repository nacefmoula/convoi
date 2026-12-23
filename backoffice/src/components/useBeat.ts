import { useEffect, useRef } from 'react';

export const BEAT = 5; // secondes

/** Battement donné par un « worker » : dans un onglet caché, le navigateur ralentirait un minuteur ordinaire à un par minute. */
export function useBeat(onBeat: () => void) {
  const latest = useRef(onBeat);
  useEffect(() => {
    latest.current = onBeat;
  });
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${BEAT * 1000})`], { type: 'text/javascript' }));
    const worker = new Worker(url);
    worker.onmessage = () => latest.current();
    return () => {
      worker.terminate();
      URL.revokeObjectURL(url);
    };
  }, []);
}
