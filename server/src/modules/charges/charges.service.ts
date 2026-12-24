import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Charge, ChargeNature, ChargePayment, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { csvCents, csvFile } from '../../common/csv';
import { formatDay, toDate, today } from '../../common/dates';
import { lockKey, lockRows } from '../../common/lock';
import { textKey } from '../../common/text-key';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { UploadedFileData, detectFileType } from '../files/upload';
import { ChargeFiltersDto, CreateChargeDto, CreateNatureDto, ListChargesDto, UpdateChargeDto, UpdateNatureDto } from './charges.dto';

type Tx = Prisma.TransactionClient;
const ENTITY = 'Charge';
const EXPORT_LIMIT = 20_000;

export const PAYMENT_LABELS: Record<ChargePayment, string> = {
  CARD: 'Carte', TRANSFER: 'Virement', DIRECT_DEBIT: 'Prélèvement', CHEQUE: 'Chèque', CASH: 'Espèces', OTHER: 'Autre',
};

const INCLUDE = {
  nature: { select: { id: true, label: true, inStructure: true } },
  receipt: { select: { id: true, mimeType: true, originalName: true } },
  createdBy: { select: { firstName: true, lastName: true } },
  cancelledBy: { select: { firstName: true, lastName: true } },
} satisfies Prisma.ChargeInclude;
type ChargeRow = Prisma.ChargeGetPayload<{ include: typeof INCLUDE }>;

/** « Café de la Gare » et « CAFE DE LA GARE. » sont le même fournisseur. */
const same = (a: string, b: string) => textKey(a) === textKey(b);

/** Charges de la société : COMPTA et SUPER_ADMIN. Aucune suppression : une erreur s'annule avec un motif. */
@Injectable()
export class ChargesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  // ---------- lecture ----------

  async list({ page, pageSize, ...filters }: ListChargesDto) {
    const where = await this.whereOf(filters);
    const [rows, total, sums] = await this.prisma.$transaction([
      this.prisma.charge.findMany({ where, include: INCLUDE, orderBy: [{ spentOn: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.charge.count({ where }),
      this.prisma.charge.aggregate({ where, _sum: { amountTtcCents: true, vatCents: true } }),
    ]);
    const duplicates = await this.duplicateIds();
    return {
      items: rows.map((row) => present(row, duplicates)),
      total,
      totalTtcCents: sums._sum.amountTtcCents ?? 0,
      totalVatCents: sums._sum.vatCents ?? 0,
      page,
      pageSize,
    };
  }

  async get(id: string) {
    const row = await this.prisma.charge.findUnique({ where: { id }, include: INCLUDE });
    if (!row) throw new NotFoundException('Charge introuvable');
    const duplicates = await this.duplicateIds();
    const twins = duplicates.has(id)
      ? await this.prisma.charge.findMany({ where: { ...twinKey(row), cancelledAt: null, id: { not: id } }, select: { id: true, comment: true, createdAt: true } })
      : [];
    return { ...present(row, duplicates), twins };
  }

  /** Ce qui attend une vérification : justificatif manquant, doublon probable. */
  async checks() {
    const [noReceipt, duplicates] = await Promise.all([
      this.prisma.charge.count({ where: { cancelledAt: null, receiptId: null } }),
      this.duplicateIds(),
    ]);
    const both = await this.prisma.charge.count({ where: { id: { in: [...duplicates] }, receiptId: null } });
    return { noReceipt, duplicates: duplicates.size, total: noReceipt + duplicates.size - both };
  }

  /** Totaux d'une année, par mois et par nature, hors charges annulées. */
  async totals(year: number) {
    const [rows, natures] = await Promise.all([
      this.prisma.charge.findMany({
        where: { cancelledAt: null, spentOn: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } },
        select: { natureId: true, spentOn: true, amountTtcCents: true, vatCents: true },
      }),
      this.natures(),
    ]);
    const months = () => Array.from({ length: 12 }, () => 0);
    const byNature = new Map<string, { months: number[]; totalCents: number; count: number }>();
    const byMonth = months();
    for (const row of rows) {
      const line = byNature.get(row.natureId) ?? { months: months(), totalCents: 0, count: 0 };
      const month = row.spentOn.getUTCMonth();
      line.months[month] += row.amountTtcCents;
      line.totalCents += row.amountTtcCents;
      line.count += 1;
      byMonth[month] += row.amountTtcCents;
      byNature.set(row.natureId, line);
    }
    return {
      year,
      months: byMonth,
      totalCents: byMonth.reduce((a, b) => a + b, 0),
      vatCents: rows.reduce((sum, r) => sum + (r.vatCents ?? 0), 0),
      count: rows.length,
      natures: natures.filter((n) => byNature.has(n.id)).map((n) => ({ id: n.id, label: n.label, inStructure: n.inStructure, ...byNature.get(n.id)! })),
    };
  }

  async exportCsv(filters: ChargeFiltersDto, actor: AuthUser) {
    const where = await this.whereOf(filters);
    const total = await this.prisma.charge.count({ where });
    if (total > EXPORT_LIMIT) throw new BadRequestException(`${total} lignes : l'export est limité à ${EXPORT_LIMIT}. Réduisez la période ou ajoutez un filtre.`);
    const rows = await this.prisma.charge.findMany({ where, include: INCLUDE, orderBy: [{ spentOn: 'asc' }, { createdAt: 'asc' }] });
    const duplicates = await this.duplicateIds();
    await this.audit.log({ actor, action: 'EXPORT', entity: ENTITY, after: { lignes: rows.length, filtres: filters } });
    const yes = (value: boolean) => (value ? 'oui' : 'non');
    return csvFile([
      ['Date', 'Nature', 'Fournisseur', 'Montant TTC', 'TVA', 'Moyen de paiement', 'Payé par', 'Commentaire', 'Justificatif', 'Doublon probable', 'Comprise dans les frais de structure', 'Annulée le', 'Motif d’annulation'],
      ...rows.map((c) => [
        formatDay(c.spentOn), c.nature.label, c.supplier, csvCents(c.amountTtcCents), c.vatCents === null ? '' : csvCents(c.vatCents), PAYMENT_LABELS[c.payment], c.paidBy, c.comment ?? '',
        yes(!!c.receiptId), yes(duplicates.has(c.id)), yes(c.nature.inStructure), c.cancelledAt ? formatDay(today(c.cancelledAt)) : '', c.cancelReason ?? '',
      ]),
    ]);
  }

  // ---------- écriture ----------

  async create({ file: _file, confirmDuplicate, requestId, ...dto }: CreateChargeDto, receipt: UploadedFileData | undefined, actor: AuthUser) {
    const key = requestId && `${actor.id}:${requestId}`;
    const known = () => this.prisma.charge.findUnique({ where: { requestId: key }, select: { id: true } });
    const sent = key && (await known());
    if (sent) return this.get(sent.id);
    try {
      const id = await this.files.transaction(actor, async (tx, files) => {
        const data = await this.check(tx, dto);
        const duplicateChecked = await this.checkTwins(tx, data, confirmDuplicate);
        const receiptId = receipt ? await files.add(accepted(receipt)) : null;
        const created = await tx.charge.create({ data: { ...data, receiptId, duplicateChecked, requestId: key, createdById: actor.id } });
        await this.audit.log({ actor, action: 'CREATE', entity: ENTITY, entityId: created.id, after: created }, tx);
        return created.id;
      });
      return await this.get(id);
    } catch (error) {
      // Deux envois de la même charge en même temps : le second trouve la première, dans la base ou comme « doublon probable » d'elle-même
      const first = key && (error instanceof ConflictException || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) && (await known());
      if (first) return this.get(first.id);
      throw error;
    }
  }

  async update(id: string, { file: _file, confirmDuplicate, ...dto }: UpdateChargeDto, receipt: UploadedFileData | undefined, actor: AuthUser) {
    await this.files.transaction(actor, async (tx, files) => {
      const before = await this.lock(tx, id);
      const data = await this.check(tx, { ...before, spentOn: iso(before.spentOn), ...dto }, before.natureId);
      const moved = twinOf(before) !== twinOf(data);
      const duplicateChecked = moved || confirmDuplicate ? await this.checkTwins(tx, data, confirmDuplicate, id) : before.duplicateChecked;
      // L'ancien justificatif n'est pas effacé : l'administrateur peut le retrouver depuis le journal d'audit
      const receiptId = receipt ? await files.add(accepted(receipt)) : before.receiptId;
      const after = await tx.charge.update({ where: { id }, data: { ...data, receiptId, duplicateChecked } });
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before, after }, tx);
    });
    return this.get(id);
  }

  /** Jamais de suppression : la charge reste visible, avec son motif d'annulation. */
  async cancel(id: string, reason: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, id);
      const after = await tx.charge.update({ where: { id }, data: { cancelledAt: new Date(), cancelReason: reason, cancelledById: actor.id } });
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before, after }, tx);
    });
    return this.get(id);
  }

  // ---------- natures ----------

  async natures() {
    const [natures, used] = await Promise.all([
      this.prisma.chargeNature.findMany({ orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.charge.groupBy({ by: ['natureId'], _count: true }),
    ]);
    return natures.map((n) => ({ ...n, used: used.find((u) => u.natureId === n.id)?._count ?? 0 }));
  }

  async createNature({ label, inStructure }: CreateNatureDto, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const all = await tx.chargeNature.findMany();
      if (all.some((n) => same(n.label, label))) throw new ConflictException('Une nature porte déjà ce nom');
      const created = await tx.chargeNature.create({ data: { label, inStructure, position: Math.max(0, ...all.map((n) => n.position)) + 1 } });
      await this.audit.log({ actor, action: 'CREATE', entity: 'ChargeNature', entityId: created.id, after: created }, tx);
      return { ...created, used: 0 };
    });
  }

  async updateNature(id: string, dto: UpdateNatureDto, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const all = await tx.chargeNature.findMany();
      const before = all.find((n) => n.id === id);
      if (!before) throw new NotFoundException('Nature introuvable');
      if (dto.label && all.some((n) => n.id !== id && same(n.label, dto.label!))) throw new ConflictException('Une nature porte déjà ce nom');
      if (dto.active === false && before.active && all.filter((n) => n.active).length === 1) throw new ConflictException('Gardez au moins une nature active');
      const after = await tx.chargeNature.update({ where: { id }, data: dto });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'ChargeNature', entityId: id, before, after }, tx);
    });
    return (await this.natures()).find((n) => n.id === id)!;
  }

  // ---------- règles ----------

  private async lock(tx: Tx, id: string): Promise<Charge> {
    await lockRows(tx, 'Charge', [id]);
    const charge = await tx.charge.findUnique({ where: { id } });
    if (!charge) throw new NotFoundException('Charge introuvable');
    if (charge.cancelledAt) throw new ConflictException('Cette charge est annulée : elle ne se modifie plus');
    return charge;
  }

  /** Contrôles d'une charge ; `currentNatureId` : nature déjà utilisée par cette charge, acceptée même désactivée. */
  private async check(tx: Tx, dto: Omit<CreateChargeDto, 'file' | 'confirmDuplicate' | 'requestId'>, currentNatureId?: string) {
    const spentOn = toDate(dto.spentOn) as Date;
    if (spentOn > today()) throw new BadRequestException('La date de la charge est dans le futur');
    const nature: ChargeNature | null = await tx.chargeNature.findUnique({ where: { id: dto.natureId } });
    if (!nature) throw new BadRequestException('Nature de charge inconnue');
    if (!nature.active && nature.id !== currentNatureId) throw new BadRequestException(`La nature « ${nature.label} » n’est plus proposée : choisissez-en une autre`);
    const comment = dto.comment?.trim() || null;
    if (nature.requiresComment && !comment) throw new BadRequestException(`Nature « ${nature.label} » : précisez la dépense dans le commentaire`);
    const vatCents = dto.vatCents ?? null;
    if (vatCents !== null && vatCents >= dto.amountTtcCents) throw new BadRequestException('La TVA doit être inférieure au montant TTC');
    const key = textKey(dto.supplier);
    if (!key) throw new BadRequestException('Indiquez le nom du fournisseur');
    return { spentOn, natureId: nature.id, supplier: dto.supplier, supplierKey: key, amountTtcCents: dto.amountTtcCents, vatCents, payment: dto.payment, paidBy: dto.paidBy, comment };
  }

  /** Même date, même montant, même fournisseur : on demande une confirmation. Confirmé, le groupe n'est plus signalé. */
  private async checkTwins(tx: Tx, data: { spentOn: Date; amountTtcCents: number; supplierKey: string }, confirmed?: boolean, id?: string): Promise<boolean> {
    await lockKey(tx, `charge:${twinOf(data)}`); // des envois simultanés passent l'un après l'autre : chacun voit la charge du précédent
    const twins = await tx.charge.findMany({ where: { ...twinKey(data), cancelledAt: null, id: id && { not: id } }, select: { id: true, supplier: true } });
    if (!twins.length) return false;
    if (!confirmed) {
      throw new ConflictException({
        statusCode: 409,
        code: 'CHARGE_DUPLICATE',
        message: `Doublon probable : une charge « ${twins[0].supplier} » du même montant existe déjà au ${formatDay(data.spentOn)}`,
      });
    }
    await tx.charge.updateMany({ where: { id: { in: twins.map((t) => t.id) } }, data: { duplicateChecked: true } });
    return true;
  }

  /** Charges en cours qui ont une jumelle, et qu'une personne n'a pas encore vérifiées. */
  private async duplicateIds(): Promise<Set<string>> {
    const groups = await this.prisma.charge.groupBy({ by: ['spentOn', 'amountTtcCents', 'supplierKey'], where: { cancelledAt: null }, _count: true, having: { id: { _count: { gt: 1 } } } });
    if (!groups.length) return new Set();
    const rows = await this.prisma.charge.findMany({
      where: { cancelledAt: null, duplicateChecked: false, OR: groups.map(({ spentOn, amountTtcCents, supplierKey: key }) => ({ spentOn, amountTtcCents, supplierKey: key })) },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  private async whereOf({ from, to, natureId, payment, q, status = 'ACTIVE', check }: ChargeFiltersDto): Promise<Prisma.ChargeWhereInput> {
    if (from && to && from > to) throw new BadRequestException('La date de début suit la date de fin');
    const contains = q?.trim() ? { contains: q.trim().replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const } : undefined;
    const and: Prisma.ChargeWhereInput[] = [];
    if (contains) and.push({ OR: [{ supplier: contains }, { comment: contains }, { paidBy: contains }, ...(textKey(q!) ? [{ supplierKey: { contains: textKey(q!) } }] : [])] });
    if (check) {
      const duplicates = check === 'NO_RECEIPT' ? [] : [...(await this.duplicateIds())];
      and.push({ OR: [...(check === 'DUPLICATE' ? [] : [{ receiptId: null }]), ...(check === 'NO_RECEIPT' ? [] : [{ id: { in: duplicates } }])] });
    }
    return {
      natureId,
      payment,
      spentOn: from || to ? { gte: toDate(from) ?? undefined, lte: toDate(to) ?? undefined } : undefined,
      cancelledAt: check || status === 'ACTIVE' ? null : status === 'CANCELLED' ? { not: null } : undefined,
      AND: and,
    };
  }
}

const iso = (day: Date) => day.toISOString().slice(0, 10);
const twinKey = ({ spentOn, amountTtcCents, supplierKey: key }: { spentOn: Date; amountTtcCents: number; supplierKey: string }) => ({ spentOn, amountTtcCents, supplierKey: key });
const twinOf = (c: { spentOn: Date; amountTtcCents: number; supplierKey: string }) => `${iso(c.spentOn)}|${c.amountTtcCents}|${c.supplierKey}`;

/** JPEG, PNG ou PDF : de quoi joindre le justificatif à la comptabilité (un WEBP ne se convertit pas en PDF). */
function accepted(receipt: UploadedFileData) {
  if (detectFileType(receipt.buffer, false).mimeType === 'image/webp') throw new BadRequestException('Justificatif : photo JPEG ou PNG, ou PDF');
  return receipt;
}

const present = ({ supplierKey: _key, requestId: _request, ...row }: ChargeRow, duplicates: Set<string>) => ({
  ...row,
  missingReceipt: !row.receiptId && !row.cancelledAt,
  duplicate: duplicates.has(row.id),
});
