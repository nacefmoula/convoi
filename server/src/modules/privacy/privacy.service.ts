import { ConflictException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { today } from '../../common/dates';
import { addMonths } from '../../common/lease';
import { lockRows } from '../../common/lock';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { SettingsService } from '../settings/settings.service';
import { purgePersonalData } from './retention';

const EVERY_MS = 24 * 3_600_000;
/** Lignes du journal qui décrivent la personne : leur contenu part avec elle. */
const PERSONAL = ['Appointment', 'Device', 'DriverCostSheet', 'DriverDocument', 'DriverNote', 'Expense', 'Leave', 'LeaveAdjustment', 'MonthlyRating', 'Warning'];
/** Lignes de l'entreprise où d'anciennes versions ont recopié le nom du conducteur : seul ce nom part. */
const WITH_NAME = ['Assignment', 'Breakdown', 'DutySession', 'Inspection', 'MaintenanceRequest', 'Mission', 'Waybill'];
const NAMES = { select: { firstName: true, lastName: true } } as const;

/** Protection des données : effacement automatique au bout des durées réglées, anonymisation d'un conducteur parti. */
@Injectable()
export class PrivacyService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PrivacyService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly settings: SettingsService,
  ) {}

  onApplicationBootstrap() {
    const purge = () => void this.purge().catch((e) => this.logger.error(e));
    purge();
    this.timer = setInterval(purge, EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async purge(now = new Date()) {
    return purgePersonalData(this.prisma, await this.settings.retention(), now);
  }

  /** Durées réglées, et conducteurs partis depuis assez longtemps pour être anonymisés. */
  async overview() {
    const settings = await this.settings.retention();
    const due = await this.prisma.driver.findMany({
      where: { status: 'LEFT', anonymizedAt: null, leftOn: { lte: addMonths(today(), -settings.departedDriverMonths) } },
      select: { id: true, leftOn: true, user: NAMES },
      orderBy: { leftOn: 'asc' },
    });
    return { settings, due: due.map(({ user, ...driver }) => ({ ...driver, ...user })) };
  }

  /**
   * Conducteur parti : efface son identité, ses documents et ses données RH, sans retour possible. Restent, sans son nom, ce que
   * l'entreprise doit garder : missions, lettres de voiture, factures, notes de frais (justificatifs comptables), dates de congés, états des lieux,
   * et son coût annuel (sans lui, le résultat des années passées changerait).
   */
  async anonymizeDriver(id: string, early: boolean, actor: AuthUser) {
    const { departedDriverMonths } = await this.settings.retention();
    await this.files.transaction(actor, async (tx, files) => {
      await lockRows(tx, 'Driver', [id]);
      const driver = await tx.driver.findUnique({ where: { id }, include: { documents: true, notes: true, warnings: true, appointments: true, ratings: true, leaves: true, leaveAdjustments: true, devices: true, expenses: true, inspections: true, alerts: { include: { photos: true } }, receipts: { include: { message: { include: { _count: { select: { receipts: true } } } } } } } });
      if (!driver) throw new NotFoundException('Conducteur introuvable');
      if (driver.anonymizedAt) throw new ConflictException('Ce conducteur est déjà anonymisé');
      if (driver.status !== 'LEFT') throw new ConflictException('Seul un conducteur sorti de l’entreprise peut être anonymisé');
      const allowedFrom = driver.leftOn && addMonths(driver.leftOn, departedDriverMonths);
      if (!early && (!allowedFrom || allowedFrom > today())) {
        const since = driver.leftOn ? `depuis moins de ${departedDriverMonths} mois` : 'mais sa date de sortie n’est pas renseignée';
        throw new ConflictException({ statusCode: 409, code: 'KEEP_LONGER', message: `Ce conducteur est parti ${since} : la paie ou un litige peut encore demander ses données` });
      }

      const own = { driverId: id };
      const messages = driver.receipts.filter((r) => r.message.confidential || r.message._count.receipts === 1).map((r) => r.messageId);
      // Fichiers : d'abord détachés (la base l'exige), puis effacés du disque une fois la transaction validée
      const scans = [driver.photoId, ...driver.documents.map((d) => d.fileId), ...driver.inspections.map((i) => i.signatureId), ...driver.alerts.flatMap((a) => a.photos.map((p) => p.id))];
      await tx.alert.deleteMany({ where: own });
      await tx.appointment.deleteMany({ where: own });
      await tx.warning.deleteMany({ where: own });
      await tx.driverNote.deleteMany({ where: own });
      await tx.monthlyRating.deleteMany({ where: own });
      await tx.driverDocument.deleteMany({ where: own });
      await tx.messageReceipt.deleteMany({ where: own });
      await tx.message.deleteMany({ where: { id: { in: messages } } });
      await tx.gpsPosition.deleteMany({ where: own });
      await tx.inspection.updateMany({ where: own, data: { signatureId: null } });
      await tx.leave.updateMany({ where: own, data: { comment: null, decisionNote: null } });
      await tx.leaveAdjustment.updateMany({ where: own, data: { reason: 'Texte effacé (conducteur anonymisé)' } });
      await tx.expense.updateMany({ where: own, data: { comment: null, rejectionReason: null } });
      await tx.driverCostSheet.updateMany({ where: own, data: { note: null } });
      await tx.session.deleteMany({ where: { userId: driver.userId } });
      for (const device of driver.devices) {
        await tx.device.update({ where: { id: device.id }, data: { name: 'Appareil', installationId: `anonyme-${device.id}`, revokedAt: device.revokedAt ?? new Date() } });
      }
      await tx.driver.update({
        where: { id },
        data: {
          employeeNo: null, birthDate: null, address: null, contractType: null, photo: { disconnect: true }, anonymizedAt: new Date(),
          user: {
            update: {
              firstName: 'Conducteur', lastName: `anonymisé ${id.slice(0, 4)}`, email: `anonyme-${id}@supprime.invalid`, phone: null,
              passwordHash: null, activationCodeHash: null, activationExpiresAt: null, isActive: false, tokenVersion: { increment: 1 },
            },
          },
        },
      });
      for (const fileId of scans) await files.remove(fileId);
      // Fichiers gardés (lettres de voiture, justificatifs) : leur nom d'origine peut contenir le sien
      await tx.fileAsset.updateMany({ where: { ownerDriverId: id }, data: { originalName: 'document' } });

      // Journal : la trace (qui, quand, quelle action) reste ; les valeurs copiées et ses adresses IP partent
      await tx.auditLog.updateMany({ where: { entityId: { in: [id, driver.userId, ...messages, ...driver.alerts.map((a) => a.id)] } }, data: { before: Prisma.DbNull, after: Prisma.DbNull } });
      // Par conducteur, et non par identifiant : un document ou une note supprimés avant aujourd'hui y ont laissé leur contenu
      await tx.$executeRaw`UPDATE "AuditLog" SET "before" = NULL, "after" = NULL WHERE "entity" IN (${Prisma.join(PERSONAL)}) AND (${id} IN ("before"->>'driverId', "after"->>'driverId'))`;
      await tx.$executeRaw`UPDATE "AuditLog" SET "before" = "before" - 'driver', "after" = "after" - 'driver' WHERE "entity" IN (${Prisma.join(WITH_NAME)}) AND (${id} IN ("before"->>'driverId', "after"->>'driverId'))`;
      // Calculs de trajet enregistrés : son nom y est affiché
      await tx.$executeRaw`UPDATE "CostCalculation" SET "result" = jsonb_set("result", '{driver,name}', to_jsonb(${`Conducteur anonymisé ${id.slice(0, 4)}`}::text), false) WHERE "driverId" = ${id}`;
      await tx.auditLog.updateMany({ where: { userId: driver.userId }, data: { ip: null } });
      await this.audit.log({ actor, action: 'ANONYMIZE', entity: 'Driver', entityId: id }, tx);
    });
    return { id, anonymized: true };
  }
}
