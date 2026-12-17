import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays, today, toDate } from '../../common/dates';
import { EQUIPMENT_THRESHOLDS, controlStatus } from '../../common/equipment';
import { addMonths } from '../../common/lease';
import { PrismaService } from '../../prisma/prisma.service';
import { AlertsService } from '../alerts/alerts.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { UploadedFileData } from '../files/upload';
import { AssignEquipmentDto, CreateControlDto, CreateEquipmentDto, ListEquipmentDto, UnassignEquipmentDto, UpdateEquipmentDto } from './equipment.dto';

const VEHICLE = { select: { id: true, code: true, plate: true } } as const;
const PERSON = { select: { firstName: true, lastName: true } } as const;
const CURRENT = { where: { endedAt: null }, include: { truck: VEHICLE, trailer: VEHICLE }, take: 1 } as const;

type Row = Prisma.EquipmentGetPayload<{ include: { assignments: typeof CURRENT } }>;

@Injectable()
export class EquipmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly alerts: AlertsService,
  ) {}

  /** Liste filtrée, avec le chiffre global (tout le parc de matériels, quel que soit le filtre). */
  async list(query: ListEquipmentDto) {
    const now = today();
    const soon = addDays(now, Math.max(...EQUIPMENT_THRESHOLDS));
    const live: Prisma.EquipmentWhereInput = { condition: { not: 'OUT_OF_SERVICE' } };
    const where: Prisma.EquipmentWhereInput = {
      category: query.category,
      condition: query.condition,
      ...(query.q ? { OR: [{ name: { contains: query.q, mode: 'insensitive' } }, { serialNumber: { contains: query.q, mode: 'insensitive' } }] } : {}),
      ...(query.truckId || query.trailerId ? { assignments: { some: { endedAt: null, truckId: query.truckId, trailerId: query.trailerId } } } : {}),
      ...(query.view === 'control' ? { ...live, nextControlAt: { lte: soon } } : {}),
      ...(query.view === 'overdue' ? { ...live, nextControlAt: { lt: now } } : {}),
      ...(query.view === 'unassigned' ? { assignments: { none: { endedAt: null } } } : {}),
      ...(query.view === 'assigned' ? { assignments: { some: { endedAt: null } } } : {}),
    };
    const [rows, total, all, overdue, dueSoon, unassigned] = await this.prisma.$transaction([
      this.prisma.equipment.findMany({
        where,
        include: { assignments: CURRENT },
        // Les contrôles les plus pressants d'abord, puis par désignation
        orderBy: [{ nextControlAt: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.equipment.count({ where }),
      this.prisma.equipment.count(),
      this.prisma.equipment.count({ where: { ...live, nextControlAt: { lt: now } } }),
      this.prisma.equipment.count({ where: { ...live, nextControlAt: { gte: now, lte: soon } } }),
      this.prisma.equipment.count({ where: { condition: { not: 'OUT_OF_SERVICE' }, assignments: { none: { endedAt: null } } } }),
    ]);
    return { items: rows.map((r) => view(r, now)), total, page: query.page, pageSize: query.pageSize, summary: { total: all, overdue, dueSoon, unassigned } };
  }

  /** Fiche : historique des affectations et des contrôles en plus. */
  async get(id: string) {
    const row = await this.prisma.equipment.findUnique({ where: { id }, include: { assignments: CURRENT } });
    if (!row) throw new NotFoundException('Matériel introuvable');
    const [history, controls] = await Promise.all([
      this.prisma.equipmentAssignment.findMany({
        where: { equipmentId: id },
        orderBy: { startedAt: 'desc' },
        include: { truck: VEHICLE, trailer: VEHICLE, assignedBy: PERSON },
      }),
      this.prisma.equipmentControl.findMany({
        where: { equipmentId: id },
        orderBy: [{ performedAt: 'desc' }, { createdAt: 'desc' }],
        include: { createdBy: PERSON, file: { select: { id: true, originalName: true, mimeType: true } } },
      }),
    ]);
    return {
      ...view(row, today()),
      history: history.map(({ truck, trailer, ...h }) => ({ ...h, vehicle: vehicleOf(truck, trailer) })),
      controls,
    };
  }

  async create(dto: CreateEquipmentDto, actor: AuthUser) {
    const id = await this.prisma.$transaction(async (tx) => {
      const created = await tx.equipment.create({ data: toData(dto) as Prisma.EquipmentCreateInput });
      await this.audit.log({ actor, action: 'CREATE', entity: 'Equipment', entityId: created.id, after: created }, tx);
      return created.id;
    });
    await this.alerts.syncExpiry();
    return this.get(id);
  }

  async update(id: string, dto: UpdateEquipmentDto, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.equipment.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Matériel introuvable');
      const after = await tx.equipment.update({ where: { id }, data: toData(dto) });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Equipment', entityId: id, before, after }, tx);
      // Hors service : le matériel quitte son véhicule
      if (after.condition === 'OUT_OF_SERVICE' && before.condition !== 'OUT_OF_SERVICE') await this.endCurrent(tx, id, actor, 'Passé hors service');
    });
    await this.alerts.syncExpiry();
    return this.get(id);
  }

  /** Correction d'une erreur de saisie : refusée dès qu'il y a un historique (affectation ou contrôle) ; on passe alors « Hors service ». */
  async remove(id: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.equipment.findUnique({ where: { id }, include: { _count: { select: { assignments: true, controls: true } } } });
      if (!before) throw new NotFoundException('Matériel introuvable');
      if (before._count.assignments || before._count.controls) {
        throw new ConflictException('Ce matériel a un historique (affectations ou contrôles) : il ne se supprime pas, passez-le « Hors service »');
      }
      const { _count, ...plain } = before;
      await tx.equipment.delete({ where: { id } });
      await this.audit.log({ actor, action: 'DELETE', entity: 'Equipment', entityId: id, before: plain }, tx);
    });
    await this.alerts.syncExpiry();
  }

  /** Affecte à un camion ou à une remorque ; l'affectation en cours, s'il y en a une, est close dans la même transaction. */
  async assign(id: string, dto: AssignEquipmentDto, actor: AuthUser) {
    if (!!dto.truckId === !!dto.trailerId) throw new BadRequestException('Indiquez un camion ou une remorque (un seul)');
    try {
      await this.prisma.$transaction(async (tx) => {
        const equipment = await tx.equipment.findUnique({ where: { id }, select: { id: true, condition: true } });
        if (!equipment) throw new NotFoundException('Matériel introuvable');
        if (equipment.condition === 'OUT_OF_SERVICE') throw new ConflictException('Ce matériel est hors service : on ne l\'affecte pas');
        const vehicle = dto.truckId
          ? await tx.truck.findUnique({ where: { id: dto.truckId }, select: { id: true, status: true } })
          : await tx.trailer.findUnique({ where: { id: dto.trailerId! }, select: { id: true, status: true } });
        if (!vehicle) throw new NotFoundException(dto.truckId ? 'Camion introuvable' : 'Remorque introuvable');
        if (vehicle.status === 'RETIRED') throw new ConflictException('Ce véhicule est retiré : on n\'y affecte plus de matériel');
        const current = await tx.equipmentAssignment.findFirst({ where: { equipmentId: id, endedAt: null } });
        if (current && (current.truckId ?? current.trailerId) === vehicle.id) throw new ConflictException('Ce matériel est déjà affecté à ce véhicule');
        if (current) await this.endCurrent(tx, id, actor);
        const created = await tx.equipmentAssignment.create({
          data: { equipmentId: id, truckId: dto.truckId, trailerId: dto.trailerId, note: dto.note ?? null, assignedById: actor.id },
        });
        await this.audit.log({ actor, action: 'CREATE', entity: 'EquipmentAssignment', entityId: created.id, after: created }, tx);
      });
    } catch (error) {
      // Deux affectations en même temps : la base n'en garde qu'une ouverte
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Ce matériel vient d\'être affecté ailleurs, réessayez');
      throw error;
    }
    return this.get(id);
  }

  /** Retire le matériel de son véhicule (il reste dans le parc, non affecté). */
  async unassign(id: string, dto: UnassignEquipmentDto, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      if (!(await tx.equipment.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Matériel introuvable');
      if (!(await this.endCurrent(tx, id, actor, dto.note ?? null))) throw new ConflictException('Ce matériel n\'est affecté à aucun véhicule');
    });
    return this.get(id);
  }

  /**
   * Enregistre un contrôle réalisé et son document. Le prochain contrôle est celui indiqué, sinon celui que donne la périodicité du matériel.
   * Un contrôle antérieur au dernier connu (saisie d'historique) est conservé sans toucher à la date du prochain contrôle.
   */
  async addControl(id: string, dto: CreateControlDto, file: UploadedFileData | undefined, actor: AuthUser) {
    const performedAt = toDate(dto.performedAt)!;
    if (performedAt.getTime() > today().getTime()) throw new BadRequestException('Le contrôle ne peut pas être daté dans le futur');
    const given = toDate(dto.nextControlAt) ?? null;
    if (given && given.getTime() <= performedAt.getTime()) throw new BadRequestException('Le prochain contrôle doit être après le contrôle réalisé');

    await this.files.transaction(actor, async (tx, files) => {
      const equipment = await tx.equipment.findUnique({ where: { id } });
      if (!equipment) throw new NotFoundException('Matériel introuvable');
      if (equipment.condition === 'OUT_OF_SERVICE') throw new ConflictException('Ce matériel est hors service : plus de contrôle à enregistrer');
      const next = given ?? (equipment.controlEveryMonths ? addMonths(performedAt, equipment.controlEveryMonths) : null);
      const latest = await tx.equipmentControl.findFirst({ where: { equipmentId: id }, orderBy: { performedAt: 'desc' }, select: { performedAt: true } });
      const control = await tx.equipmentControl.create({
        data: { equipmentId: id, performedAt, nextControlAt: next, previousNextControlAt: equipment.nextControlAt, note: dto.note ?? null, fileId: file ? await files.add(file) : undefined, createdById: actor.id },
      });
      await this.audit.log({ actor, action: 'CREATE', entity: 'EquipmentControl', entityId: control.id, after: control }, tx);
      if (!latest || performedAt.getTime() >= latest.performedAt.getTime()) {
        const after = await tx.equipment.update({ where: { id }, data: { nextControlAt: next } });
        await this.audit.log({ actor, action: 'UPDATE', entity: 'Equipment', entityId: id, before: equipment, after }, tx);
      }
    });
    await this.alerts.syncExpiry();
    return this.get(id);
  }

  /**
   * Supprime le DERNIER contrôle (le plus récent) : erreur de saisie. Son document est effacé, l'opération est écrite dans le journal, et le prochain contrôle
   * est recalculé : celui du contrôle précédent, sinon celui d'avant ce contrôle. Tout autre contrôle est refusé (409) : l'historique ne se troue pas.
   */
  async removeControl(id: string, controlId: string, actor: AuthUser) {
    await this.files.transaction(actor, async (tx, files) => {
      const equipment = await tx.equipment.findUnique({ where: { id } });
      if (!equipment) throw new NotFoundException('Matériel introuvable');
      const [last, previous] = await tx.equipmentControl.findMany({ where: { equipmentId: id }, orderBy: [{ performedAt: 'desc' }, { createdAt: 'desc' }], take: 2 });
      if (!last || last.id !== controlId) {
        if (!(await tx.equipmentControl.findFirst({ where: { id: controlId, equipmentId: id }, select: { id: true } }))) throw new NotFoundException('Contrôle introuvable');
        throw new ConflictException('Seul le dernier contrôle peut être supprimé');
      }
      const next = previous ? previous.nextControlAt : last.previousNextControlAt;
      await tx.equipmentControl.delete({ where: { id: last.id } });
      await files.remove(last.fileId);
      await this.audit.log({ actor, action: 'DELETE', entity: 'EquipmentControl', entityId: last.id, before: last }, tx);
      const after = await tx.equipment.update({ where: { id }, data: { nextControlAt: next } });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Equipment', entityId: id, before: equipment, after }, tx);
    });
    await this.alerts.syncExpiry();
    return this.get(id);
  }

  /** Ferme l'affectation ouverte (s'il y en a une) et l'écrit dans le journal. Renvoie `true` si elle existait. */
  private async endCurrent(tx: Prisma.TransactionClient, equipmentId: string, actor: AuthUser, note?: string | null) {
    const current = await tx.equipmentAssignment.findFirst({ where: { equipmentId, endedAt: null } });
    if (!current) return false;
    const after = await tx.equipmentAssignment.update({ where: { id: current.id }, data: { endedAt: new Date(), note: note ?? current.note } });
    await this.audit.log({ actor, action: 'UPDATE', entity: 'EquipmentAssignment', entityId: current.id, before: current, after }, tx);
    return true;
  }
}

const vehicleOf = (truck: { id: string; code: string; plate: string } | null, trailer: { id: string; code: string; plate: string } | null) =>
  truck ? { kind: 'truck' as const, ...truck } : trailer ? { kind: 'trailer' as const, ...trailer } : null;

/** Un matériel tel que l'écran l'affiche : véhicule actuel et état du contrôle. */
function view(row: Row, now: Date) {
  const { assignments, ...equipment } = row;
  const [current] = assignments;
  return {
    ...equipment,
    current: current ? { id: current.id, since: current.startedAt, vehicle: vehicleOf(current.truck, current.trailer) } : null,
    control: controlStatus(equipment.condition === 'OUT_OF_SERVICE' ? null : equipment.nextControlAt, now),
  };
}

function toData(dto: CreateEquipmentDto | UpdateEquipmentDto) {
  const { purchasedAt, nextControlAt, ...rest } = dto;
  return { ...rest, purchasedAt: toDate(purchasedAt), nextControlAt: toDate(nextControlAt) };
}
