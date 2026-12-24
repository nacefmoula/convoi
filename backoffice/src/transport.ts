// Transport d'une mission (km, jours, péages) : passage entre les champs de l'écran et l'API.
import { changed } from './fields.ts';
import type { ReturnMode } from './cost/types';
import type { KmSource } from './types';

/** Transport d'une mission, en centimes pour les péages (comme l'API). */
export interface TransportValues {
  plannedKm?: number | null;
  plannedKmSource?: KmSource | null;
  plannedDays?: number | null;
  plannedTollsCents?: number | null;
  actualKm?: number | null;
  actualDays?: number | null;
  actualDriverDays?: number | null;
  loadingMeters?: number | string | null;
  actualTollsCents?: number | null;
  costCalculationId?: string | null;
  returnMode?: ReturnMode;
  returnLoadedKm?: number | null;
  gpsPartialKm?: number | null;
}

const toEuros = (cents?: number | null) => (cents == null ? undefined : cents / 100);

/** Valeurs de la mission → champs du formulaire (péages en euros). */
export const transportForm = (m: TransportValues) => ({
  plannedKm: m.plannedKm ?? undefined, plannedKmSource: m.plannedKmSource ?? undefined, plannedDays: m.plannedDays ?? undefined, plannedTolls: toEuros(m.plannedTollsCents),
  actualKm: m.actualKm ?? undefined, actualDays: m.actualDays ?? undefined, actualDriverDays: m.actualDriverDays ?? undefined, actualTolls: toEuros(m.actualTollsCents),
  costCalculationId: m.costCalculationId ?? undefined,
  returnMode: m.returnMode ?? 'VIDE', returnLoadedKm: m.returnLoadedKm ?? undefined,
  loadingMeters: m.loadingMeters == null ? undefined : Number(m.loadingMeters),
});

export type TransportForm = ReturnType<typeof transportForm>;

/** Péages en euros → centimes ; un champ absent reste absent (= pas touché), un champ vidé devient `null`. */
export function transportBody<T extends object>(values: T): object {
  const { plannedTolls, actualTolls, ...rest } = values as T & { plannedTolls?: number | null; actualTolls?: number | null };
  const cents = (euros?: number | null) => (euros == null ? null : Math.round(euros * 100));
  return {
    ...rest,
    ...('plannedTolls' in values ? { plannedTollsCents: cents(plannedTolls) } : {}),
    ...('actualTolls' in values ? { actualTollsCents: cents(actualTolls) } : {}),
  };
}

const PLANNED = ['plannedKm', 'plannedKmSource', 'plannedDays', 'plannedTolls', 'returnMode', 'returnLoadedKm'];

/** Mission modifiée : seulement ce qui a changé depuis l'ouverture de la fenêtre. */
export function missionChanges(opened: object, values: object): object {
  const diff = changed(opened, values) as Record<string, unknown>;
  const all = values as Record<string, unknown>;
  // Les km et leur origine vont ensemble
  if ('plannedKm' in diff || 'plannedKmSource' in diff) Object.assign(diff, { plannedKm: all.plannedKm ?? null, plannedKmSource: all.plannedKmSource ?? null });
  // L'API remplit ce qui manque avec le calcul choisi : on redonne ce qui est déjà saisi, qui prime
  if (diff.costCalculationId) for (const key of PLANNED) if (all[key] != null) diff[key] = all[key];
  return transportBody(diff);
}

/**
 * Transport corrigé : seulement ce qui a changé. La mission a pu être livrée pendant la saisie : les km et jours réels, figés à la livraison,
 * ne sont pas remplacés par les champs encore vides de la fenêtre.
 */
export function transportChanges(opened: object, { costCalculationId: _calculation, ...values }: Partial<TransportForm>): object {
  const diff = changed(opened, values.returnMode === 'CHARGE' ? values : { ...values, returnLoadedKm: undefined });
  // Des km modifiés ici sont « saisis »
  return transportBody('plannedKm' in diff ? { ...diff, plannedKmSource: diff.plannedKm == null ? null : 'MANUAL' } : diff);
}
