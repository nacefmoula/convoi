import { useApi } from '../api';
import type { Invoice, Page } from '../types';

/** Factures émises dont il reste quelque chose à encaisser, avoirs déduits, de la plus urgente à la moins urgente. */
export function useUnpaid(enabled: boolean): Invoice[] | undefined {
  const params = { type: 'INVOICE', status: 'ISSUED', pageSize: 200 };
  const unpaid = useApi<Page<Invoice>>('/invoices', { params: { ...params, paymentStatus: 'UNPAID' }, enabled, every: 60 });
  const partial = useApi<Page<Invoice>>('/invoices', { params: { ...params, paymentStatus: 'PARTIAL' }, enabled, every: 60 });
  if (!unpaid.data || !partial.data) return undefined;
  return [...unpaid.data.items, ...partial.data.items]
    .filter((invoice) => Number(invoice.balanceDue) > 0)
    .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
}
