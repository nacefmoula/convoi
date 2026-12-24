// Envois à l'API : un seul à la fois, et reconnaissables s'il faut les refaire.
import { useEffect, useRef, useState } from 'react';
import { changed } from './fields.ts';

/** Travail qui ne se lance pas deux fois : un double-clic part avant que le bouton ne soit grisé. Le second appel ne fait rien (`undefined`). */
export function useOnce<A extends unknown[], R>(work: (...args: A) => Promise<R>): (...args: A) => Promise<R | undefined> {
  const busy = useRef(false);
  return async (...args) => {
    if (busy.current) return undefined;
    busy.current = true;
    try {
      return await work(...args);
    } finally {
      busy.current = false;
    }
  };
}

/** Identifiants d'envoi : le même tant que le contenu ne change pas, un autre sinon. */
export function sendIds(newId: () => string | undefined = () => crypto.randomUUID?.()) {
  let last: { content: string; id?: string } | undefined;
  return {
    of(content: unknown): string | undefined {
      // Un fichier n'a pas de texte à comparer : son nom, sa taille et sa date le distinguent
      const text = JSON.stringify(content, (_key, value: unknown) => (value instanceof File ? [value.name, value.size, value.lastModified] : value));
      if (last?.content !== text) last = { content: text, id: newId() };
      return last.id;
    },
    /** Nouvelle saisie : même avec le même contenu, c'est un autre enregistrement. */
    reset() {
      last = undefined;
    },
  };
}

/**
 * Identifiant à joindre à une création (`requestId`) : si la réponse se perd et que la personne recommence, l'API reconnaît l'envoi et ne
 * crée pas de doublon. `reset` à l'ouverture de la fenêtre.
 */
export const useSendIds = () => useState(() => sendIds())[0];

/** Formulaire posé dans une page (pas dans une fenêtre) : seul ce qui a changé depuis le dernier enregistrement part à l'API. */
export function useChanges<T extends object>(initial: T) {
  const [opened, setOpened] = useState(initial);
  return {
    of: (values: T) => changed(opened, values),
    saved: (values: T) => setOpened(values),
  };
}

/** Valeur qui ne suit la saisie qu'après une courte pause : une demande par pause, pas une par frappe. */
export function useDebounced<T>(value: T, ms: number): T {
  const [late, setLate] = useState(value);
  const key = JSON.stringify(value);
  useEffect(() => {
    const timer = setTimeout(() => setLate(value), ms);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- la clé JSON suffit
  }, [key, ms]);
  return late;
}
