import { EQUIPMENT_CONTROL } from '../labels';
import type { Equipment } from '../types';
import { StatusTag } from './ui';

/** État du contrôle périodique, avec le délai (« Contrôle proche, J-18 », « Contrôle échu depuis 12 j »). */
export function ControlTag({ control }: { control: Equipment['control'] }) {
  const { status, daysLeft } = control;
  const detail = daysLeft === null ? undefined
    : status === 'OVERDUE' ? `Contrôle échu depuis ${-daysLeft} j`
      : status === 'SOON' ? (daysLeft === 0 ? "Contrôle aujourd'hui" : `Contrôle proche, J-${daysLeft}`) : undefined;
  return <StatusTag labels={EQUIPMENT_CONTROL} value={status}>{detail}</StatusTag>;
}
