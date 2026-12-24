import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DriverDocument, DriverDocumentType } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays, toDate, today } from '../../common/dates';
import { assertDriverFileOpen } from '../../common/driver-file';
import { expiryStatus } from '../../common/expiry';
import { lockRows } from '../../common/lock';
import { PrismaService } from '../../prisma/prisma.service';
import { AlertsService } from '../alerts/alerts.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { UploadedFileData } from '../files/upload';
import { SettingsService } from '../settings/settings.service';
import { CreateDriverDocumentDto, UpdateDriverDocumentDto } from './documents.dto';

const ENTITY = 'DriverDocument';

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly alerts: AlertsService,
    private readonly settings: SettingsService,
  ) {}

  async list(driverId: string, includeArchived = false) {
    await this.ensureDriver(driverId);
    const documents = await this.prisma.driverDocument.findMany({
      where: { driverId, archivedAt: includeArchived ? undefined : null },
      orderBy: [{ type: 'asc' }, { createdAt: 'desc' }],
    });
    return this.withStatus(documents);
  }

  async expiring(days: number) {
    const documents = await this.prisma.driverDocument.findMany({
      where: { archivedAt: null, expiresAt: { lte: addDays(today(), days) }, driver: { status: { not: 'LEFT' } } },
      include: { driver: { select: { id: true, user: { select: { firstName: true, lastName: true } } } } },
      orderBy: { expiresAt: 'asc' },
    });
    return this.withStatus(documents);
  }

  /** Ajouter un document du même type archive l'ancien (renouvellement). */
  async create(driverId: string, dto: CreateDriverDocumentDto, file: UploadedFileData | undefined, actor: AuthUser) {
    const created = await this.files.transaction(actor, async (tx, files) => {
      await lockRows(tx, 'Driver', [driverId]); // deux envois du même type : le second archive bien le premier
      await assertDriverFileOpen(tx, driverId);
      if (dto.type !== DriverDocumentType.AUTRE) {
        const previous = await tx.driverDocument.findMany({ where: { driverId, type: dto.type, archivedAt: null } });
        for (const before of previous) {
          const after = await tx.driverDocument.update({ where: { id: before.id }, data: { archivedAt: new Date() } });
          await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: before.id, before, after }, tx);
        }
      }
      const document = await tx.driverDocument.create({
        data: {
          driverId,
          type: dto.type,
          number: dto.number,
          issuedAt: toDate(dto.issuedAt),
          expiresAt: toDate(dto.expiresAt),
          fileId: file ? await files.add(file, { ownerDriverId: driverId }) : undefined,
        },
      });
      await this.audit.log({ actor, action: 'CREATE', entity: ENTITY, entityId: document.id, after: document }, tx);
      return document;
    });
    await this.alerts.syncExpiry();
    return (await this.withStatus([created]))[0];
  }

  async update(id: string, dto: UpdateDriverDocumentDto, file: UploadedFileData | undefined, actor: AuthUser) {
    const before = await this.find(id);
    if (before.archivedAt) throw new BadRequestException('Un document archivé ne peut pas être modifié');

    const updated = await this.files.transaction(actor, async (tx, files) => {
      const fileId = file ? await files.add(file, { ownerDriverId: before.driverId }) : undefined;
      const after = await tx.driverDocument.update({
        where: { id },
        data: { number: dto.number, issuedAt: toDate(dto.issuedAt), expiresAt: toDate(dto.expiresAt), fileId },
      });
      if (fileId) await files.remove(before.fileId);
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before, after }, tx);
      return after;
    });
    await this.alerts.syncExpiry();
    return (await this.withStatus([updated]))[0];
  }

  async remove(id: string, actor: AuthUser) {
    const before = await this.find(id);
    await this.files.transaction(actor, async (tx, files) => {
      await tx.driverDocument.delete({ where: { id } });
      await files.remove(before.fileId);
      await this.audit.log({ actor, action: 'DELETE', entity: ENTITY, entityId: id, before }, tx);
    });
    await this.alerts.syncExpiry(); // ferme les alertes du document supprimé
  }

  private async withStatus<T extends DriverDocument>(documents: T[]) {
    const thresholds = await this.settings.documentThresholds();
    return documents.map((doc) => ({ ...doc, ...expiryStatus(doc.expiresAt, thresholds, undefined, doc.type) }));
  }

  private async find(id: string) {
    const document = await this.prisma.driverDocument.findUnique({ where: { id } });
    if (!document) throw new NotFoundException('Document introuvable');
    return document;
  }

  private async ensureDriver(id: string) {
    if (!(await this.prisma.driver.count({ where: { id } }))) throw new NotFoundException('Conducteur introuvable');
  }
}
