// Valeurs maximales acceptées par l'API, dans son unité (centimes, Mc, dixièmes de litre...). Signalées sous le champ avant l'envoi :
// la saisie n'est jamais corrigée en silence.
import type { FormRule } from 'antd';
import { readable } from './errors';

const LIMITS: Record<string, { max: number; hint?: string }> = {
  consumptionDeciL: { max: 1_000, hint: 'souvent 25 à 40' },
  annualKm: { max: 1_000_000, hint: 'souvent 80 000 à 130 000' },
  tyreLifeKm: { max: 2_000_000, hint: 'souvent 100 000 à 250 000' },
  travelMeals: { max: 100_000 }, travelSnacks: { max: 100_000 }, travelNights: { max: 100_000 }, travelGrandDeplacement: { max: 100_000 },
  annualHours: { max: 8_784 }, ticpeRefundCentsPerHl: { max: 100_000 }, ceilingPmssMilli: { max: 100_000 },
  contractKm: { max: 5_000_000 }, contractKmPerYear: { max: 1_000_000 }, contractStartKm: { max: 5_000_000 },
};

/** « 38, 69 » ou « fr » : espaces, minuscules et virgules en trop acceptés à la saisie, retirés à l'envoi. */
export const cleanZone = (value?: string | null) => (value ?? '').replace(/\s/g, '').toUpperCase().split(/[;,]/).filter(Boolean).join(',');
export const zoneRule = (national: boolean): FormRule => ({
  validator: (_, value?: string) => {
    const zone = cleanZone(value);
    return !zone || (national && zone === 'FR') || /^[0-9AB]{2,3}(,[0-9AB]{2,3})*$/.test(zone)
      ? Promise.resolve() : Promise.reject(new Error('Numéros de département, par exemple 38, 69'));
  },
});

/** Règle de formulaire : « 2 000 000 km au maximum (souvent 100 000 à 250 000). » */
export function atMost(field: string): FormRule[] {
  // Par défaut : 10 millions d'euros pour un montant, 1 000 € au km ou au litre
  const { max, hint } = LIMITS[field] ?? { max: field.endsWith('Mc') ? 100_000_000 : 1_000_000_000 };
  const message = `${readable(field, max)} au maximum${hint ? ` (${hint})` : ''}.`;
  return [{ validator: (_, value?: number | null) => (value != null && value > max ? Promise.reject(new Error(message)) : Promise.resolve()) }];
}
