import { detachEquipment } from '../equipment/equipment.helpers';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, VehicleStatus } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { toDate } from '../../common/dates';
import { requireNoImmobilizingBreakdown } from '../../common/breakdown-check';
import { canReadLeaseDocuments, isLeaseDocument } from '../../common/lease';
import { lockRows } from '../../common/lock';
import { lockAssignments } from '../../common/overlap';
import { expiryStatus, worstStatus } from '../../common/expiry';
import { PrismaService } from '../../prisma/prisma.service';
import { AlertsService } from '../alerts/alerts.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { UploadedFileData } from '../files/upload';
import { SettingsService } from '../settings/settings.service';
import { ListVehiclesDto } from './fleet.dto';
import { assertNotAssigned, retirement } from './retirement';

export type VehicleKind = 'truck' | 'trailer';

export const VEHICLE = {
  truck: { entity: 'Truck', key: 'truckId', label: 'Camion' },
  trailer: { entity: 'Trailer', key: 'trailerId', label: 'Remorque' },
} as const;

type VehicleInput = { firstRegisteredAt?: string; nextMaintenanceAt?: string; status?: VehicleStatus };

/** Camions et remorques se gèrent de la même façon. */
@Injectable()
export class VehiclesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly alerts: AlertsService,
    private readonly settings: SettingsService,
  ) {}

  /** Les deux tables ont les mêmes champs pour ce qu'on en fait ici : on les type comme Truck. */
  private model(kind: VehicleKind, db: Prisma.TransactionClient = this.prisma): Prisma.TruckDelegate {
    return db[kind] as unknown as Prisma.TruckDelegate;
  }

  async list(kind: VehicleKind, query: ListVehiclesDto, reader: AuthUser) {
    const contains = query.q ? { contains: query.q, mode: 'insensitive' as const } : undefined;
    const where: Prisma.TruckWhereInput = {
      status: query.status,
      OR: contains ? [{ code: contains }, { plate: contains }] : undefined,
    };
    const [rows, total] = await Promise.all([
      this.model(kind).findMany({
        where,
        orderBy: { code: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.model(kind).count({ where }),
    ]);
    const documents = await this.documents(kind, rows.map((r) => r.id), { reader });
    const items = rows.map((row) => {
      const own = documents.filter((d) => d[VEHICLE[kind].key] === row.id);
      return { ...row, documentStatus: worstStatus(own.map((d) => d.status)) };
    });
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** Fiche complète : documents et affectations en cours ou à venir. */
  async get(kind: VehicleKind, id: string, reader?: AuthUser) {
    const vehicle = await this.find(kind, id);
    const [documents, assignments] = await Promise.all([
      this.documents(kind, [id], { reader }),
      this.prisma.assignment.findMany({
        where: { [VEHICLE[kind].key]: id, status: { in: ['PLANNED', 'ACTIVE'] }, endAt: { gte: new Date() } },
        orderBy: { startAt: 'asc' },
        include: {
          driver: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
          truck: { select: { id: true, code: true } },
          trailer: { select: { id: true, code: true } },
        },
      }),
    ]);
    return { ...vehicle, documentStatus: worstStatus(documents.map((d) => d.status)), documents, assignments };
  }

  async create(kind: VehicleKind, dto: VehicleInput, actor: AuthUser) {
    const id = await this.prisma.$transaction(async (tx) => {
      const data = { ...toData(dto), ...(kind === 'truck' ? retirement(null, dto.status) : {}) } as Prisma.TruckUncheckedCreateInput;
      const created = await this.model(kind, tx).create({ data });
      await this.audit.log({ actor, action: 'CREATE', entity: VEHICLE[kind].entity, entityId: created.id, after: created }, tx);
      return created.id;
    });
    return this.get(kind, id);
  }

  async update(kind: VehicleKind, id: string, dto: VehicleInput, actor: AuthUser) {
    const link = { [VEHICLE[kind].key]: id } as { truckId: string } | { trailerId: string };
    const statusChanges = await this.prisma.$transaction(async (tx) => {
      if (dto.status === 'RETIRED') await lockAssignments(tx); // aucune affectation ne peut se créer pendant ce temps
      await lockRows(tx, VEHICLE[kind].entity, [id]);
      const before = await this.find(kind, id, tx);
      if (dto.status === 'AVAILABLE' && before.status !== 'AVAILABLE') await requireNoImmobilizingBreakdown(tx, link);
      if (dto.status === 'RETIRED' && before.status !== 'RETIRED') await assertNotAssigned(tx, link);
      const after = await this.model(kind, tx).update({ where: { id }, data: { ...toData(dto), ...(kind === 'truck' ? retirement(before.status, dto.status) : {}) } });
      await this.audit.log({ actor, action: 'UPDATE', entity: VEHICLE[kind].entity, entityId: id, before, after }, tx);
      // Véhicule retiré : ses matériels sont détachés (affectations closes, écrites dans le journal)
      if (after.status === 'RETIRED' && before.status !== 'RETIRED') await detachEquipment(tx, this.audit, link, actor);
      if (kind === 'truck' && after.mileageKm !== before.mileageKm) {
        await this.alerts.closeMileage(tx, id, `Kilométrage corrigé : ${before.mileageKm} → ${after.mileageKm} km`, actor);
      }
      return after.status !== before.status;
    });
    if (statusChanges) await this.alerts.syncExpiry();
    return this.get(kind, id);
  }

  /** Suppression réservée aux saisies erronées : un véhicule qui a servi se « retire ». */
  async remove(kind: VehicleKind, id: string, actor: AuthUser) {
    const before = await this.find(kind, id);
    const where = { [VEHICLE[kind].key]: id };
    const history = await Promise.all([
      this.prisma.assignment.count({ where }),
      this.prisma.inspection.count({ where }),
      this.prisma.breakdown.count({ where }),
      this.prisma.maintenanceRequest.count({ where }),
    ]);
    if (history.some((count) => count > 0)) {
      throw new ConflictException(`${VEHICLE[kind].label} avec un historique : passez son statut à « Retiré »`);
    }

    await this.files.transaction(actor, async (tx, files) => {
      const documents = await tx.vehicleDocument.findMany({ where });
      await tx.vehicleDocument.deleteMany({ where });
      await this.model(kind, tx).delete({ where: { id } });
      for (const fileId of [before.photoId, ...documents.map((d) => d.fileId)]) await files.remove(fileId);
      await this.audit.log({ actor, action: 'DELETE', entity: VEHICLE[kind].entity, entityId: id, before }, tx);
    });
    await this.alerts.syncExpiry();
  }

  async setPhoto(kind: VehicleKind, id: string, file: UploadedFileData, actor: AuthUser) {
    await this.files.transaction(actor, async (tx, files) => {
      await lockRows(tx, VEHICLE[kind].entity, [id]);
      const before = await this.find(kind, id, tx);
      const photoId = await files.add(file, { imageOnly: true });
      const after = await this.model(kind, tx).update({ where: { id }, data: { photoId } });
      await files.remove(before.photoId);
      await this.audit.log({ actor, action: 'UPDATE', entity: VEHICLE[kind].entity, entityId: id, before, after }, tx);
    });
    return this.get(kind, id);
  }

  /** `reader` : les documents du contrat de location ne sont pas renvoyés à qui n'a pas l'écran LLD / LOA. */
  async documents(kind: VehicleKind, ids: string[], { includeArchived = false, reader }: { includeArchived?: boolean; reader?: AuthUser } = {}) {
    const [documents, thresholds] = await Promise.all([
      this.prisma.vehicleDocument.findMany({
        where: { [VEHICLE[kind].key]: { in: ids }, archivedAt: includeArchived ? undefined : null },
        orderBy: [{ type: 'asc' }, { createdAt: 'desc' }],
      }),
      this.settings.alertThresholds(),
    ]);
    return documents
      .filter((doc) => !reader || !isLeaseDocument(doc.type) || canReadLeaseDocuments(reader.role))
      .map((doc) => ({ ...doc, ...expiryStatus(doc.expiresAt, thresholds) }));
  }

  async find(kind: VehicleKind, id: string, db: Prisma.TransactionClient = this.prisma) {
    const vehicle = await this.model(kind, db).findUnique({ where: { id } });
    if (!vehicle) throw new NotFoundException(`${VEHICLE[kind].label} introuvable`);
    return vehicle;
  }
}

function toData(dto: VehicleInput) {
  return {
    ...dto,
    firstRegisteredAt: toDate(dto.firstRegisteredAt),
    nextMaintenanceAt: toDate(dto.nextMaintenanceAt),
  };
}
