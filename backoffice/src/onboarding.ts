import { useSyncExternalStore } from 'react';

/**
 * Ce que chaque compte a déjà vu (ONBOARDING.md, partie B).
 * Gardé dans ce navigateur en attendant la route `/me/onboarding` de l'API : sur un autre poste, l'accueil revient une fois.
 */
interface Progress {
  welcomed: boolean;
  folded: boolean;
  /** Pages déjà ouvertes. */
  visited: string[];
  /** Aides de page déjà lues (clés de `guide.ts`) ; « * » : ne plus en ouvrir toute seule. */
  guides: string[];
}

const EMPTY: Progress = { welcomed: false, folded: false, visited: [], guides: [] };
const EVENT = 'convoi:accueil';
const keyOf = (userId: string) => `convoi.accueil.${userId}`;

const parse = (raw: string | null): Progress => {
  try {
    return { ...EMPTY, ...(JSON.parse(raw ?? '{}') as Partial<Progress>) };
  } catch {
    return EMPTY;
  }
};

const subscribe = (notify: () => void) => {
  window.addEventListener(EVENT, notify);
  window.addEventListener('storage', notify);
  return () => {
    window.removeEventListener(EVENT, notify);
    window.removeEventListener('storage', notify);
  };
};

export function useOnboarding(userId: string) {
  const progress = parse(useSyncExternalStore(subscribe, () => localStorage.getItem(keyOf(userId))));
  const save = (change: Partial<Progress>) => {
    localStorage.setItem(keyOf(userId), JSON.stringify({ ...parse(localStorage.getItem(keyOf(userId))), ...change }));
    window.dispatchEvent(new Event(EVENT));
  };
  return {
    ...progress,
    save,
    visit: (path: string) => {
      if (!progress.visited.includes(path)) save({ visited: [...progress.visited, path] });
    },
  };
}
