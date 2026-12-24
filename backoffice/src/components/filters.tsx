import { Button, Input } from 'antd';
import { FilterX, Search } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { Labels } from '../labels';

export interface Filters<T extends object> {
  values: T;
  set: (change: Partial<T>) => void;
  clear: () => void;
  /** Au moins un filtre est posé. */
  active: boolean;
}

/** Filtres d'une liste, retrouvés au retour sur la page (jusqu'à la fermeture de l'onglet du navigateur). */
export function useFilters<T extends object>(page: string, initial: T): Filters<T> {
  const key = `convoi.filtres.${page}`;
  const [values, setValues] = useState<T>(() => {
    try {
      return { ...initial, ...(JSON.parse(sessionStorage.getItem(key) ?? '{}') as Partial<T>) };
    } catch {
      return initial;
    }
  });
  const save = (next: T) => {
    sessionStorage.setItem(key, JSON.stringify(next));
    setValues(next);
  };
  return {
    values,
    set: (change) => save({ ...values, ...change }),
    clear: () => save(initial),
    active: (Object.keys({ ...initial, ...values }) as (keyof T)[]).some((name) => (values[name] ?? '') !== (initial[name] ?? '')),
  };
}

/** Recherche envoyée après une courte pause dans la frappe. */
export function SearchField({ value, onChange, placeholder }: { value?: string; onChange: (value: string) => void; placeholder: string }) {
  const [text, setText] = useState(value ?? '');
  const [known, setKnown] = useState(value);
  if (value !== known) { // « Effacer les filtres » vide aussi le champ
    setKnown(value);
    setText(value ?? '');
  }
  useEffect(() => {
    if (text.trim() === (value ?? '')) return;
    const timer = setTimeout(() => onChange(text.trim()), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <Input prefix={<Search />} placeholder={placeholder} aria-label={placeholder} allowClear maxLength={60} value={text}
      onChange={(event) => setText(event.target.value)} style={{ width: 260 }} />
  );
}

export const ClearFilters = ({ filters }: { filters: Filters<object> }) =>
  filters.active ? <Button type="text" icon={<FilterX />} onClick={filters.clear}>Effacer les filtres</Button> : null;

/** Pastilles « Tous » puis une par statut. */
export const statusChips = (labels: Labels, all: ReactNode = 'Tous') => [
  { value: '', label: all },
  ...Object.entries(labels).map(([value, { text }]) => ({ value, label: text })),
];
