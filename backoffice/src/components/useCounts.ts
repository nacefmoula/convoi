import { useApi } from '../api';
import { useCan } from '../auth';
import type { CountKey } from '../menu';
import type { Alert, Breakdown, ChargeChecks, ExpensePage, ExpiringDocument, Leave, MaintenanceRequest, Mission, Page, PennylaneState, ReminderList, Waybill } from '../types';

/** Travail en attente, selon le rôle : pastilles du menu et tableau de bord. */
export function useCounts(): Partial<Record<CountKey, number>> {
  const exploitation = useCan('EXPLOITATION');
  const missions = useApi<Page<Mission>>('/missions', { params: { status: 'DRAFT', pageSize: 1 }, enabled: exploitation, every: 30 });
  const documents = useApi<ExpiringDocument[]>('/driver-documents/expiring', { enabled: useCan('EXPLOITATION', 'RH'), every: 60 });
  // L'exploitation affecte les lettres, la comptabilité les facture
  const box = exploitation ? { status: 'TO_ASSIGN' } : { status: 'ASSIGNED', invoiced: false };
  const waybills = useApi<Page<Waybill>>('/waybills', { params: { ...box, pageSize: 1 }, enabled: useCan('EXPLOITATION', 'COMPTA'), every: 30 });
  const urgent = useApi<Page<Alert>>('/alerts', { params: { urgent: true, status: 'OPEN', pageSize: 1 }, enabled: exploitation, every: 20 });
  const leaves = useApi<Page<Leave>>('/leaves', { params: { status: 'PENDING', pageSize: 1 }, enabled: useCan('RH'), every: 30 });
  const expenses = useApi<ExpensePage>('/expenses', { params: { status: 'PENDING', pageSize: 1 }, enabled: useCan('COMPTA'), every: 30 });
  const reminders = useApi<ReminderList>('/reminders', { params: { view: 'READY' }, enabled: useCan('COMPTA'), every: 60 });
  const charges = useApi<ChargeChecks>('/charges/checks', { enabled: useCan('COMPTA'), every: 60 });
  const pennylane = useApi<PennylaneState>('/pennylane/status', { enabled: useCan('COMPTA'), every: 60 });
  // À prendre en charge par le parc ; l'exploitation consulte seulement
  const parc = useCan('PARC');
  const open = { params: { status: 'OPEN', pageSize: 1 }, enabled: parc, every: 30 };
  const breakdowns = useApi<Page<Breakdown>>('/breakdowns', open);
  const requests = useApi<Page<MaintenanceRequest>>('/maintenance-requests', open);
  const repairs = breakdowns.data && requests.data && breakdowns.data.total + requests.data.total;
  return { repairs, expenses: expenses.data?.total, leaves: leaves.data?.total, urgent: urgent.data?.total, missions: missions.data?.total, documents: documents.data?.length, waybills: waybills.data?.total, reminders: reminders.data?.counts.READY, charges: charges.data?.total, accounting: pennylane.data?.available ? pennylane.data.counts.ERROR : undefined };
}
