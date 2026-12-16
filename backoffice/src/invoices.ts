import dayjs from 'dayjs';
import { todayIso } from './format';
import type { Invoice } from './types';

/** Jours de retard de paiement ; 0 si la facture n'est pas en retard. */
export const lateDays = (i: Invoice) =>
  i.status === 'ISSUED' && i.dueDate && Number(i.balanceDue) > 0 ? Math.max(0, dayjs(todayIso()).diff(i.dueDate.slice(0, 10), 'day')) : 0;
