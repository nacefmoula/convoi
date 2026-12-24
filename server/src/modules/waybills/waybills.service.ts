import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Waybill, WaybillPageKind } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { lockRows } from '../../common/lock';
import { PaginationDto } from '../../common/pagination.dto';
import { textKey } from '../../common/text-key';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { checkScan } from '../billing/scans';
import { FilesService } from '../files/files.service';
import { UploadedFileData } from '../files/upload';
import { activeInvoiceLine } from './invoiced';
import { AssignWaybillDto, CreateWaybillDto, ListWaybillsDto } from './waybills.dto';

/** Champ du formulaire => nature de la page, et nombre maximal. */
export const PAGE_FIELDS = {
  pages: { kind: WaybillPageKind.DOCUMENT, max: 20 },
  cargo: { kind: WaybillPageKind.CARGO, max: 10 },
  reserve: { kind: WaybillPageKind.RESERVE, max: 10 },
};
type PageField = keyof typeof PAGE_FIELDS;
export type WaybillFiles = Partial<Record<PageField, UploadedFileData[]>>;

const PAGES = {
  select: { id: true, kind: true, position: true, fileId: true },
  orderBy: [{ kind: 'asc' }, { position: 'asc' }],
} satisfies Prisma.Waybill$pagesArgs;

/** Le conducteur ne voit que le nom du client, et rien de la facturation. */
const FOR_DRIVER = {
  client: { select: { name: true } },
  mission: { select: { id: true, reference: true } },
  pages: PAGES,
} satisfies Prisma.WaybillInclude;
const HIDDEN = {
  assignedById: true, clientId: true, contractId: true, requestId: true, numberKey: true, discardedById: true, discardReason: true, distinctAt: true,
} satisfies Prisma.WaybillOmit;

@Injectable()
export class WaybillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  // ---------- conducteur ----------

  /** Possible aussi après la fin du service. */
  async create(dto: CreateWaybillDto, uploads: WaybillFiles, user: AuthUser) {
    const driverId = user.driverId!;
    // Renvoi après une coupure : la lettre est déjà au bureau
    const key = dto.requestId && `${driverId}:${dto.requestId}`;
    const known = () => this.prisma.waybill.findUnique({ where: { requestId: key }, select: { id: true } });
    const sent = key && (await known());
    if (sent) return this.getMine(sent.id, driverId);

    const { pages = [], reserve = [] } = uploads;
    if (!pages.length) throw new BadRequestException('Scannez au moins une page de la lettre de voiture');
    if (dto.hasReserve) {
      if (!dto.reserveReason?.trim()) throw new BadRequestException('Indiquez le motif de la réserve');
      if (!reserve.length) throw new BadRequestException('Ajoutez au moins une photo de la réserve');
    } else if (dto.reserveReason || reserve.length) {
      throw new BadRequestException('Cochez « réserve » pour envoyer un motif ou des photos de réserve');
    }
    for (const page of pages) await checkScan(page.buffer);

    const save = this.files.transaction(user, async (tx, files) => {
      // Mission verrouillée puis relue : le bureau peut changer son client au même instant. Avant le conducteur (fichiers), comme partout.
      if (dto.missionId) await lockRows(tx, 'Mission', [dto.missionId]);
      const mission = dto.missionId ? await tx.mission.findFirst({ where: { id: dto.missionId, driverId, status: { not: 'CANCELLED' } } }) : null;
      if (dto.missionId && !mission) throw new NotFoundException('Mission introuvable');

      const saved: { kind: WaybillPageKind; position: number; fileId: string }[] = [];
      for (const [field, { kind }] of Object.entries(PAGE_FIELDS)) {
        for (const [i, upload] of (uploads[field as PageField] ?? []).entries()) {
          const fileId = await files.add(upload, { ownerDriverId: driverId, imageOnly: kind !== 'DOCUMENT' });
          saved.push({ kind, position: i + 1, fileId });
        }
      }
      const waybill = await tx.waybill.create({
        data: {
          driverId,
          missionId: mission?.id,
          clientId: mission?.clientId, // seul l'identifiant est repris ; le bureau confirme ensuite le rattachement
          loadingMeters: mission?.loadingMeters,
          ...numbered(dto.number),
          clientHint: dto.clientHint,
          hasReserve: dto.hasReserve ?? false,
          reserveReason: dto.reserveReason,
          requestId: key,
          pages: { create: saved },
        },
      });
      const entry = { entity: 'Waybill', entityId: waybill.id, after: { ...waybill, pages: saved } };
      await this.audit.log({ actor: user, action: 'CREATE', ...entry }, tx);
      return waybill.id;
    });
    const id = await save.catch(async (error: unknown) => {
      // Deux envois de la même lettre en même temps
      if (key && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return (await known())!.id;
      throw error;
    });
    return this.getMine(id, driverId);
  }

  async mine(driverId: string, { page, pageSize }: PaginationDto) {
    const where = { driverId };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.waybill.findMany({
        where,
        include: FOR_DRIVER,
        omit: HIDDEN,
        orderBy: { scannedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.waybill.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async getMine(id: string, driverId: string) {
    const waybill = await this.prisma.waybill.findFirst({
      where: { id, driverId },
      include: FOR_DRIVER,
      omit: HIDDEN,
    });
    if (!waybill) throw new NotFoundException('Lettre de voiture introuvable');
    return waybill;
  }

  // ---------- bureau ----------

  async list({ page, pageSize, invoiced, ...filters }: ListWaybillsDto) {
    const active = activeInvoiceLine(this.prisma);
    const where: Prisma.WaybillWhereInput = {
      ...filters,
      ...(invoiced === undefined ? {} : { invoiceLines: invoiced ? { some: active } : { none: active } }),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.waybill.findMany({
        where,
        include: this.include(),
        orderBy: { scannedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.waybill.count({ where }),
    ]);
    const twins = await this.twins(items);
    return { items: items.map((w) => ({ ...view(w), twins: twins(w) })), total, page, pageSize };
  }

  async get(id: string) {
    const waybill = await this.prisma.waybill.findUnique({ where: { id }, include: this.include() });
    if (!waybill) throw new NotFoundException('Lettre de voiture introuvable');
    return { ...view(waybill), twins: (await this.twins([waybill]))(waybill) };
  }

  /**
   * Doublon possible : la lettre a été scannée une deuxième fois au lieu d'être renvoyée (règles : `alike`).
   * Simple avertissement pour le bureau, qui compare les scans puis écarte la lettre en trop, ou confirme qu'elles sont différentes.
   */
  private async twins(items: Comparable[]) {
    const keys = [...new Set(items.flatMap((w) => w.numberKey ?? []))];
    const missions = [...new Set(items.flatMap((w) => w.missionId ?? []))];
    const others: Comparable[] = items.length
      ? await this.prisma.waybill.findMany({
          where: {
            status: { not: 'DISCARDED' },
            OR: [
              { missionId: { in: missions } },
              { numberKey: { in: keys } },
              ...items.map((w) => ({ driverId: w.driverId, scannedAt: { gt: new Date(w.scannedAt.getTime() - RESCAN_MS), lt: new Date(w.scannedAt.getTime() + RESCAN_MS) } })),
            ],
          },
          select: { id: true, number: true, numberKey: true, driverId: true, missionId: true, clientHint: true, scannedAt: true, distinctAt: true, status: true },
          orderBy: { scannedAt: 'asc' },
        })
      : [];
    return (waybill: Comparable) =>
      waybill.status === 'DISCARDED' ? [] : others.filter((o) => o.id !== waybill.id && alike(o, waybill)).map(({ id, number, scannedAt }) => ({ id, number, scannedAt }));
  }

  /** Écarte une lettre en double ou envoyée par erreur. Rien n'est effacé : elle se retrouve dans « Écartées », avec son motif. */
  async discard(id: string, reason: string, actor: AuthUser) {
    await this.change(id, actor, (before) => {
      if (before.status === 'DISCARDED') throw new ConflictException('Cette lettre de voiture est déjà écartée');
      return { status: 'DISCARDED', discardedAt: new Date(), discardedById: actor.id, discardReason: reason };
    });
    return this.get(id);
  }

  async restore(id: string, actor: AuthUser) {
    await this.change(id, actor, (before) => {
      if (before.status !== 'DISCARDED') throw new ConflictException('Cette lettre de voiture n’est pas écartée');
      return { status: before.assignedAt ? 'ASSIGNED' : 'TO_ASSIGN', discardedAt: null, discardedById: null, discardReason: null };
    });
    return this.get(id);
  }

  /** Les scans ont été comparés : l'avertissement disparaît pour cette lettre et les autres. Une lettre reçue ensuite serait signalée de nouveau. */
  async distinct(id: string, actor: AuthUser) {
    const { twins } = await this.get(id);
    const ids = [id, ...twins.map((t) => t.id)];
    await this.prisma.$transaction(async (tx) => {
      await tx.waybill.updateMany({ where: { id: { in: ids } }, data: { distinctAt: new Date() } });
      for (const entityId of ids) await this.audit.log({ actor, action: 'UPDATE', entity: 'Waybill', entityId, after: { comparees: ids, doublon: false } }, tx);
    });
    return this.get(id);
  }

  /** Modifie une lettre non facturée, sous verrou. */
  private async change(id: string, actor: AuthUser, decide: (before: Waybill) => Prisma.WaybillUncheckedUpdateInput) {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockOpen(tx, id);
      const after = await tx.waybill.update({ where: { id }, data: decide(before) });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Waybill', entityId: id, before, after }, tx);
    });
  }

  private async lockOpen(tx: Prisma.TransactionClient, id: string): Promise<Waybill> {
    await lockRows(tx, 'Waybill', [id]);
    const waybill = await tx.waybill.findUnique({ where: { id } });
    if (!waybill) throw new NotFoundException('Lettre de voiture introuvable');
    if (await tx.invoiceLine.count({ where: { waybillId: id, ...activeInvoiceLine(this.prisma) } })) {
      throw new ConflictException('Cette lettre de voiture figure déjà sur une facture');
    }
    return waybill;
  }

  /** Rattache (ou corrige le rattachement) tant que la lettre n'est pas facturée. */
  async assign(id: string, dto: AssignWaybillDto, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      // La mission d'abord, puis la lettre : le même ordre que pour changer le client d'une mission
      const linked = dto.missionId ?? (await tx.waybill.findUnique({ where: { id }, select: { missionId: true } }))?.missionId;
      if (linked) await lockRows(tx, 'Mission', [linked]);
      const before = await this.lockOpen(tx, id);
      if (before.status === 'DISCARDED') throw new ConflictException('Cette lettre de voiture est écartée : remettez-la d’abord dans la liste');

      const { clientId, contractId = null } = dto;
      const missionId = dto.missionId === undefined ? before.missionId : dto.missionId;
      if (!(await tx.client.count({ where: { id: clientId, isActive: true } }))) {
        throw new NotFoundException('Client introuvable');
      }
      if (contractId && !(await tx.contract.count({ where: { id: contractId, clientId } }))) {
        throw new BadRequestException("Ce contrat n'est pas celui du client choisi");
      }
      const mission = missionId ? await tx.mission.findFirst({ where: { id: missionId, clientId }, select: { loadingMeters: true, status: true } }) : null;
      if (missionId && !mission) {
        throw new BadRequestException("La mission n'est pas celle du client choisi : changez-la ou détachez-la");
      }
      if (mission?.status === 'CANCELLED') throw new BadRequestException('Cette mission est annulée : choisissez-en une autre ou détachez-la');
      // Sans précision, les mètres de plancher suivent la mission choisie
      const loadingMeters = dto.loadingMeters !== undefined ? dto.loadingMeters : missionId !== before.missionId ? (mission?.loadingMeters ?? null) : undefined;

      const after = await tx.waybill.update({
        where: { id },
        data: { clientId, contractId, missionId, ...(dto.number === undefined ? {} : numbered(dto.number)), loadingMeters, status: 'ASSIGNED', assignedById: actor.id, assignedAt: new Date() },
      });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Waybill', entityId: id, before, after }, tx);
    });
    return this.get(id);
  }

  private include() {
    return {
      driver: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
      client: { select: { id: true, name: true } },
      contract: { select: { id: true, number: true } },
      mission: { select: { id: true, reference: true, pickupCity: true, deliveryCity: true, loadingMeters: true } },
      pages: PAGES,
      invoiceLines: { where: activeInvoiceLine(this.prisma), select: { id: true } },
    } satisfies Prisma.WaybillInclude;
  }
}

type Comparable = Pick<Waybill, 'id' | 'number' | 'numberKey' | 'driverId' | 'missionId' | 'clientHint' | 'scannedAt' | 'distinctAt' | 'status'>;
const HOUR_MS = 3_600_000;
/** Sans numéro ni mission commune, seul le peu d'écart entre deux scans fait penser à un doublon. */
const RESCAN_MS = 2 * HOUR_MS;
/** Même mission et même conducteur : rescannée le lendemain ou après un week-end. */
const SAME_MISSION_MS = 7 * 24 * HOUR_MS;

/**
 * Deux lettres qui sont peut-être la même :
 * - deux numéros : le même (à la ponctuation près), et même mission ou même conducteur ;
 * - un numéro manquant, même conducteur : même mission à moins de 7 jours, ou, si l'une n'a pas de mission, à moins de 2 heures.
 * Jamais si le bureau les a déjà comparées, ni si le conducteur a écrit deux noms de client différents.
 */
function alike(a: Comparable, b: Comparable): boolean {
  const latest = Math.max(a.scannedAt.getTime(), b.scannedAt.getTime());
  if ([a, b].every((w) => w.distinctAt && w.distinctAt.getTime() >= latest)) return false;
  const [sameDriver, sameMission] = [a.driverId === b.driverId, a.missionId !== null && a.missionId === b.missionId];
  if (a.numberKey && b.numberKey) return a.numberKey === b.numberKey && (sameDriver || sameMission);
  if (!sameDriver) return false;
  const gap = Math.abs(a.scannedAt.getTime() - b.scannedAt.getTime());
  if (sameMission) return gap < SAME_MISSION_MS;
  const otherMission = a.missionId && b.missionId;
  const otherClient = a.clientHint && b.clientHint && textKey(a.clientHint) !== textKey(b.clientHint);
  return !otherMission && !otherClient && gap < RESCAN_MS;
}

/** Numéro tel que saisi, et sa clé de comparaison : toujours écrits ensemble. */
const numbered = (number: string | null | undefined) => ({ number: number?.trim() || null, numberKey: textKey(number) || null });

/** L'exploitation sait qu'une lettre est facturée, sans voir la facture. */
const view = <T extends { invoiceLines: unknown[]; requestId: string | null; numberKey: string | null; distinctAt: Date | null; loadingMeters: Prisma.Decimal | null; mission: { loadingMeters: Prisma.Decimal | null } | null }>({ invoiceLines, requestId: _requestId, numberKey: _numberKey, distinctAt: _distinctAt, ...waybill }: T) => ({
  ...waybill,
  // Mission renseignée après l'envoi de la lettre : ses mètres de plancher sont repris
  loadingMeters: waybill.loadingMeters ?? waybill.mission?.loadingMeters ?? null,
  invoiced: invoiceLines.length > 0,
});
