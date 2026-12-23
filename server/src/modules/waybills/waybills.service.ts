import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, WaybillPageKind } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { lockRows } from '../../common/lock';
import { PaginationDto } from '../../common/pagination.dto';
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
const HIDDEN = { assignedById: true, clientId: true, contractId: true, requestId: true } satisfies Prisma.WaybillOmit;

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

    // Seul l'identifiant du client est repris ; le bureau confirme ensuite le rattachement
    const mission = dto.missionId
      ? await this.prisma.mission.findFirst({ where: { id: dto.missionId, driverId, status: { not: 'CANCELLED' } } })
      : null;
    if (dto.missionId && !mission) throw new NotFoundException('Mission introuvable');

    const save = this.files.transaction(user, async (tx, files) => {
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
          clientId: mission?.clientId,
          loadingMeters: mission?.loadingMeters,
          number: dto.number?.trim() || null,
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
   * Doublon possible (la lettre rescannée au lieu d'être renvoyée) : même numéro, et même mission ou même conducteur. Le numéro est facultatif :
   * s'il manque sur l'une des deux, même mission et même conducteur à moins de deux heures d'écart.
   * Simple avertissement pour le bureau, qui compare les scans : facturer les deux ferait payer le client deux fois.
   */
  private async twins(items: Numbered[]) {
    const numbers = [...new Set(items.flatMap((w) => w.number?.trim() || []))];
    const missions = [...new Set(items.flatMap((w) => w.missionId ?? []))];
    const others: Numbered[] = numbers.length || missions.length
      ? await this.prisma.waybill.findMany({
          where: { OR: [{ missionId: { in: missions } }, ...numbers.map((number) => ({ number: { equals: number, mode: 'insensitive' as const } }))] },
          select: { id: true, number: true, driverId: true, missionId: true, scannedAt: true },
          orderBy: { scannedAt: 'asc' },
        })
      : [];
    const key = (number: string | null) => number?.trim().toLowerCase() || null;
    const alike = (a: Numbered, b: Numbered) => {
      const [sameDriver, sameMission] = [a.driverId === b.driverId, a.missionId !== null && a.missionId === b.missionId];
      if (key(a.number) && key(b.number)) return key(a.number) === key(b.number) && (sameDriver || sameMission);
      return sameDriver && sameMission && Math.abs(a.scannedAt.getTime() - b.scannedAt.getTime()) < RESCAN_MS;
    };
    return (waybill: Numbered) => others.filter((o) => o.id !== waybill.id && alike(o, waybill)).map(({ id, scannedAt }) => ({ id, scannedAt }));
  }

  /** Rattache (ou corrige le rattachement) tant que la lettre n'est pas facturée. */
  async assign(id: string, dto: AssignWaybillDto, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      await lockRows(tx, 'Waybill', [id]);
      const before = await tx.waybill.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Lettre de voiture introuvable');
      if (await tx.invoiceLine.count({ where: { waybillId: id, ...activeInvoiceLine(this.prisma) } })) {
        throw new ConflictException('Cette lettre de voiture figure déjà sur une facture');
      }

      const { clientId, contractId = null } = dto;
      const number = dto.number === undefined ? undefined : dto.number?.trim() || null;
      const missionId = dto.missionId === undefined ? before.missionId : dto.missionId;
      if (!(await tx.client.count({ where: { id: clientId, isActive: true } }))) {
        throw new NotFoundException('Client introuvable');
      }
      if (contractId && !(await tx.contract.count({ where: { id: contractId, clientId } }))) {
        throw new BadRequestException("Ce contrat n'est pas celui du client choisi");
      }
      const mission = missionId ? await tx.mission.findFirst({ where: { id: missionId, clientId }, select: { loadingMeters: true } }) : null;
      if (missionId && !mission) {
        throw new BadRequestException("La mission n'est pas celle du client choisi : changez-la ou détachez-la");
      }
      // Sans précision, les mètres de plancher suivent la mission choisie
      const loadingMeters = dto.loadingMeters !== undefined ? dto.loadingMeters : missionId !== before.missionId ? (mission?.loadingMeters ?? null) : undefined;

      const after = await tx.waybill.update({
        where: { id },
        data: { clientId, contractId, missionId, number, loadingMeters, status: 'ASSIGNED', assignedById: actor.id, assignedAt: new Date() },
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

type Numbered = { id: string; number: string | null; driverId: string; missionId: string | null; scannedAt: Date };
/** Deux lettres sans numéro de la même mission : au-delà, ce sont sans doute deux documents différents. */
const RESCAN_MS = 2 * 3_600_000;

/** L'exploitation sait qu'une lettre est facturée, sans voir la facture. */
const view = <T extends { invoiceLines: unknown[]; requestId: string | null; loadingMeters: Prisma.Decimal | null; mission: { loadingMeters: Prisma.Decimal | null } | null }>({ invoiceLines, requestId: _requestId, ...waybill }: T) => ({
  ...waybill,
  // Mission renseignée après l'envoi de la lettre : ses mètres de plancher sont repris
  loadingMeters: waybill.loadingMeters ?? waybill.mission?.loadingMeters ?? null,
  invoiced: invoiceLines.length > 0,
});
