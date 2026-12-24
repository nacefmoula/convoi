// Chiffre d'affaires d'une période : factures émises HT moins avoirs, rattachés aux missions par leurs lettres de voiture.
import { InvoiceType, Prisma } from '@prisma/client';
import { splitExactly } from '../../common/loading';
import { toCents } from '../../common/money';

export const dec = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value);
export const add = <K>(map: Map<K, number>, key: K, value: number) => map.set(key, (map.get(key) ?? 0) + value);
export const sum = (values: Iterable<number>) => [...values].reduce((total, value) => total + value, 0);

/** Ligne de facture et mission de sa lettre de voiture. */
export const REVENUE_LINE = { quantity: true, unitPriceHt: true, waybill: { select: { missionId: true } } } satisfies Prisma.InvoiceLineSelect;
export type RevenueLine = Prisma.InvoiceLineGetPayload<{ select: typeof REVENUE_LINE }>;
const lineCents = (line: RevenueLine) => toCents(dec(line.quantity).mul(line.unitPriceHt));

export interface IssuedDocument {
  type: InvoiceType;
  clientId: string;
  client: { name: string };
  totalHt: Prisma.Decimal;
  creditedInvoiceId: string | null;
  lines: RevenueLine[];
}

export interface Revenue {
  invoicedCents: number;
  creditedCents: number;
  /** Sans mission : ligne libre, ou lettre de voiture sans mission. */
  unlinkedCents: number;
  byMission: Map<string, { cents: number; clientId: string | null }>;
  byClient: Map<string, { name: string; revenueCents: number; unlinkedCents: number }>;
}

/** Part de chaque ligne liée à une mission, dans un montant total. */
function shares(document: IssuedDocument, totalCents: number, originals: Map<string, RevenueLine[]>): { missionId: string; cents: number }[] {
  if (document.type !== 'CREDIT_NOTE') {
    return document.lines.flatMap((line) => (line.waybill?.missionId ? [{ missionId: line.waybill.missionId, cents: lineCents(line) }] : []));
  }
  // Un avoir n'a pas de lettre de voiture : on le répartit comme la facture d'origine
  const lines = originals.get(document.creditedInvoiceId ?? '') ?? [];
  const weights = lines.map(lineCents);
  if (sum(weights) <= 0) return [];
  // Partage exact : aucun centime ne reste « non rattaché » à cause des arrondis
  const parts = splitExactly(totalCents, weights);
  return lines.flatMap((line, i) => (line.waybill?.missionId ? [{ missionId: line.waybill.missionId, cents: parts[i] }] : []));
}

/** `originals` : lignes des factures d'origine des avoirs, par identifiant de facture. */
export function allocateRevenue(documents: IssuedDocument[], originals: Map<string, RevenueLine[]>): Revenue {
  const revenue: Revenue = { invoicedCents: 0, creditedCents: 0, unlinkedCents: 0, byMission: new Map(), byClient: new Map() };
  for (const document of documents) {
    const credit = document.type === 'CREDIT_NOTE';
    const sign = credit ? -1 : 1;
    const total = toCents(document.totalHt);
    let unlinked = total;
    for (const { missionId, cents } of shares(document, total, originals)) {
      const mission = revenue.byMission.get(missionId) ?? { cents: 0, clientId: null };
      revenue.byMission.set(missionId, { cents: mission.cents + sign * cents, clientId: credit ? mission.clientId : document.clientId });
      unlinked -= cents;
    }
    if (credit) revenue.creditedCents += total;
    else revenue.invoicedCents += total;
    revenue.unlinkedCents += sign * unlinked;
    const client = revenue.byClient.get(document.clientId) ?? { name: document.client.name, revenueCents: 0, unlinkedCents: 0 };
    client.revenueCents += sign * total;
    client.unlinkedCents += sign * unlinked;
    revenue.byClient.set(document.clientId, client);
  }
  return revenue;
}
