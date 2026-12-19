import { EquipmentCategory } from '@prisma/client';
import { daysBetween } from './dates';

/** Paliers d'alerte d'un contrôle périodique : J-30, puis le jour J et au-delà (échu). */
export const EQUIPMENT_THRESHOLDS = [30];

export const EQUIPMENT_CATEGORY_LABELS: Record<EquipmentCategory, string> = {
  STRAPS: 'Sangles',
  CHAINS: 'Chaînes',
  EXTINGUISHER: 'Extincteur',
  PALLET_JACK: 'Transpalette',
  VEST: 'Gilet',
  OTHER: 'Autre',
};

export type ControlStatus = 'NONE' | 'OK' | 'SOON' | 'OVERDUE';

/**
 * Où en est le contrôle d'un matériel : `NONE` sans date de contrôle, `SOON` à 30 jours ou moins, `OVERDUE` une fois la date passée
 * (le jour même, il est encore à faire : `SOON`).
 */
export function controlStatus(nextControlAt: Date | null, now: Date): { status: ControlStatus; daysLeft: number | null } {
  if (!nextControlAt) return { status: 'NONE', daysLeft: null };
  const daysLeft = daysBetween(now, nextControlAt);
  return { status: daysLeft < 0 ? 'OVERDUE' : daysLeft <= Math.max(...EQUIPMENT_THRESHOLDS) ? 'SOON' : 'OK', daysLeft };
}
