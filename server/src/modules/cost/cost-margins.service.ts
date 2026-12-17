import { Injectable } from '@nestjs/common';
import { QuoteStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { lineProfit, profitOf } from '../quotes/quote-profit';
import { CostSettingsService } from './cost-settings.service';

/** Devis dont la marge compte : envoyés, acceptés ou déjà convertis en facture (ni brouillons, ni refusés). */
export const MARGIN_STATUSES: QuoteStatus[] = ['SENT', 'ACCEPTED', 'CONVERTED'];

const profitShort = ({ marginCents, marginPercent, level }: ReturnType<typeof profitOf>) => ({ marginCents, marginPercent, level });

/** Marge par client, à partir des lignes de devis reliées à un calcul de trajet. */
@Injectable()
export class CostMarginsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: CostSettingsService,
  ) {}

  async byClient() {
    const alertPpm = (await this.settings.packOrNull())?.settings.marginAlertPpm ?? 0;
    const lines = await this.prisma.quoteLine.findMany({
      where: { costCalculationId: { not: null }, quote: { status: { in: MARGIN_STATUSES } } },
      select: {
        quantity: true,
        unitPriceHt: true,
        costCalculation: { select: { totalCostCents: true } },
        quote: { select: { id: true, clientId: true, client: { select: { name: true } } } },
      },
    });

    const clients = new Map<string, { clientId: string; name: string; quotes: Set<string>; lines: number; revenueCents: number; costCents: number }>();
    for (const line of lines) {
      if (!line.costCalculation) continue;
      const { clientId, client } = line.quote;
      const entry = clients.get(clientId) ?? { clientId, name: client.name, quotes: new Set<string>(), lines: 0, revenueCents: 0, costCents: 0 };
      const profit = lineProfit(line, line.costCalculation.totalCostCents, alertPpm);
      entry.quotes.add(line.quote.id);
      entry.lines += 1;
      entry.revenueCents += profit.priceCents;
      entry.costCents += profit.costCents;
      clients.set(clientId, entry);
    }

    const rows = [...clients.values()]
      .map(({ quotes, ...c }) => {
        const { marginCents, marginPercent, level } = profitOf(c.costCents, c.revenueCents, alertPpm);
        return { ...c, quotes: quotes.size, marginCents, marginPercent, level };
      })
      // Plus grosse marge d'abord ; à marge égale, ordre alphabétique (liste stable)
      .sort((a, b) => b.marginCents - a.marginCents || a.name.localeCompare(b.name, 'fr'));
    const revenueCents = rows.reduce((sum, r) => sum + r.revenueCents, 0);
    const costCents = rows.reduce((sum, r) => sum + r.costCents, 0);
    return {
      alertPpm,
      statuses: MARGIN_STATUSES,
      total: { revenueCents, costCents, ...profitShort(profitOf(costCents, revenueCents, alertPpm)), clients: rows.length, quotes: rows.reduce((sum, r) => sum + r.quotes, 0) },
      clients: rows,
    };
  }
}
