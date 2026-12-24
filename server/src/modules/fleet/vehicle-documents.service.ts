import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { VehicleDocumentType } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { toDate } from '../../common/dates';
import { isLeaseDocument } from '../../common/lease';
import { PrismaService } from '../../prisma/prisma.service';
import { AlertsService } from '../alerts/alerts.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { UploadedFileData } from '../files/upload';
import { CreateVehicleDocumentDto, UpdateVehicleDocumentDto } from './fleet.dto';
import { VEHICLE, VehicleKind, VehiclesService } from './vehicles.service';

const ENTITY = 'VehicleDocument';

@Injectable()
export class VehicleDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vehicles: VehiclesService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly alerts: AlertsService,
  ) {}

  async list(kind: VehicleKind, vehicleId: string, reader: AuthUser) {
    await this.vehicles.find(kind, vehicleId);
    return this.vehicles.documents(kind, [vehicleId], { reader });
  }

  /** Documents du contrat LLD / LOA seulement : la comptabilité les lit sans voir le reste du dossier du véhicule. */
  async leaseDocuments(kind: VehicleKind, vehicleId: string) {
    await this.vehicles.find(kind, vehicleId);
    return (await this.vehicles.documents(kind, [vehicleId])).filter((doc) => isLeaseDocument(doc.type));
  }

  /** Ajouter un document du même type archive l'ancien (renouvellement). */
  async create(
    kind: VehicleKind,
    vehicleId: string,
    dto: CreateVehicleDocumentDto,
    file: UploadedFileData | undefined,
    actor: AuthUser,
  ) {
    await this.vehicles.find(kind, vehicleId);
    const owner = { [VEHICLE[kind].key]: vehicleId };
    const created = await this.files.transaction(actor, async (tx, files) => {
      if (dto.type !== VehicleDocumentType.AUTRE) {
        const previous = await tx.vehicleDocument.findMany({ where: { ...owner, type: dto.type, archivedAt: null } });
        for (const before of previous) {
          const after = await tx.vehicleDocument.update({ where: { id: before.id }, data: { archivedAt: new Date() } });
          await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: before.id, before, after }, tx);
        }
      }
      const document = await tx.vehicleDocument.create({
        data: {
          ...owner,
          type: dto.type,
          number: dto.number,
          expiresAt: toDate(dto.expiresAt),
          fileId: file ? await files.add(file) : undefined,
        },
      });
      await this.audit.log({ actor, action: 'CREATE', entity: ENTITY, entityId: document.id, after: document }, tx);
      return document;
    });
    await this.alerts.syncExpiry();
    return this.present(created.id);
  }

  async update(id: string, dto: UpdateVehicleDocumentDto, file: UploadedFileData | undefined, actor: AuthUser) {
    const before = await this.find(id);
    if (before.archivedAt) throw new BadRequestException('Un document archivé ne peut pas être modifié');

    await this.files.transaction(actor, async (tx, files) => {
      const fileId = file ? await files.add(file) : undefined;
      const after = await tx.vehicleDocument.update({
        where: { id },
        data: { number: dto.number, expiresAt: toDate(dto.expiresAt), fileId },
      });
      if (fileId) await files.remove(before.fileId);
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before, after }, tx);
    });
    await this.alerts.syncExpiry();
    return this.present(id);
  }

  async remove(id: string, actor: AuthUser) {
    const before = await this.find(id);
    await this.files.transaction(actor, async (tx, files) => {
      await tx.vehicleDocument.delete({ where: { id } });
      await files.remove(before.fileId);
      await this.audit.log({ actor, action: 'DELETE', entity: ENTITY, entityId: id, before }, tx);
    });
    await this.alerts.syncExpiry();
  }

  private async present(id: string) {
    const document = await this.find(id);
    const kind: VehicleKind = document.truckId ? 'truck' : 'trailer';
    const all = await this.vehicles.documents(kind, [(document.truckId ?? document.trailerId)!], { includeArchived: true });
    return all.find((d) => d.id === id);
  }

  private async find(id: string) {
    const document = await this.prisma.vehicleDocument.findUnique({ where: { id } });
    if (!document) throw new NotFoundException('Document introuvable');
    return document;
  }
}
