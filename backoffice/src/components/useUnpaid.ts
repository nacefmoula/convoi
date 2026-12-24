import { useApi } from '../api';
import type { Invoice } from '../types';

/** Factures émises dont il reste quelque chose à encaisser, avoirs déduits, de la plus urgente à la moins urgente. */
export const useUnpaid = (enabled: boolean): Invoice[] | undefined => useApi<Invoice[]>('/invoices/unpaid', { enabled, every: 60 }).data;
