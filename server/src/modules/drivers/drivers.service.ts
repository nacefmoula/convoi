import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { formatDay, toDate, today } from '../../common/dates';
import { assertDriverFileOpen } from '../../common/driver-file';
import { Thresholds, expiryStatus, worstStatus } from '../../common/expiry';
import { lockRows } from '../../common/lock';
import { PrismaService } from '../../prisma/prisma.service';
import { AlertsService } from '../alerts/alerts.service';
import { AuditService } from '../audit/audit.service';
import { DutyService } from '../duty/duty.service';
import { FilesService } from '../files/files.service';
import { UploadedFileData } from '../files/upload';
import { SettingsService } from '../settings/settings.service';
import { UsersService } from '../users/users.service';
import { CreateDriverDto, ListDriversDto, UpdateDriverDto } from './drivers.dto';

const INCLUDE = {
  user: { select: { email: true, firstName: true, lastName: true, phone: true, isActive: true } },
  documents: { where: { archivedAt: null }, orderBy: { type: 'asc' } },
} satisfies Prisma.DriverInclude;

type DriverRow = Prisma.DriverGetPayload<{ include: typeof INCLUDE }>;

@Injectable()
export class DriversService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly alerts: AlertsService,
    private readonly settings: SettingsService,
    private readonly duty: DutyService,
  ) {}

  async list(query: ListDriversDto) {
    const contains = query.q ? { contains: query.q, mode: 'insensitive' as const } : undefined;
    const where: Prisma.DriverWhereInput = {
      status: query.status,
      user: contains ? { OR: [{ firstName: contains }, { lastName: contains }, { email: contains }] } : undefined,
    };
    const [rows, total, thresholds] = await Promise.all([
      this.prisma.driver.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ user: { lastName: 'asc' } }, { user: { firstName: 'asc' } }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.driver.count({ where }),
      this.settings.documentThresholds(),
    ]);
    return { items: rows.map((row) => present(row, thresholds)), total, page: query.page, pageSize: query.pageSize };
  }

  async get(id: string) {
    return present(await this.find(id), await this.settings.documentThresholds());
  }

  async create(dto: CreateDriverDto, actor: AuthUser) {
    const { email, firstName, lastName, phone, birthDate, hiredAt, ...rest } = dto;
    const { user, activationCode } = await this.users.create(
      { email, firstName, lastName, phone, role: Role.CONDUCTEUR },
      actor,
      { ...rest, birthDate: toDate(birthDate), hiredAt: toDate(hiredAt) },
    );
    const driver = await this.get(user.driver!.id);
    return { driver, activationCode, activationExpiresAt: user.activationExpiresAt };
  }

  async update(id: string, dto: UpdateDriverDto, actor: AuthUser) {
    const before = await this.find(id);
    if (before.anonymizedAt) throw new ConflictException('Ce conducteur a été anonymisé : sa fiche ne se modifie plus');
    const { email, firstName, lastName, phone, birthDate, hiredAt, leftOn, status, stopWork, leavesChecked, ...rest } = dto;
    const statusChanges = status !== undefined && status !== before.status;

    // Sorti sans date : le dernier jour est aujourd'hui. De retour : l'ancienne date de sortie s'efface.
    let lastDay = toDate(leftOn);
    const known = lastDay === undefined ? before.leftOn : lastDay;
    if (statusChanges && status === 'LEFT' && !known) lastDay = today();
    if (statusChanges && before.status === 'LEFT' && known && known <= today()) lastDay = null;
    const [entry, exit] = [hiredAt === undefined ? before.hiredAt : toDate(hiredAt), lastDay === undefined ? before.leftOn : lastDay];
    if (entry && exit && exit < entry) throw new BadRequestException('La date de sortie précède la date d’entrée');

    if (exit && exit.getTime() !== before.leftOn?.getTime() && !leavesChecked) await this.warnLeavesAfter(id, exit);
    const stops = statusChanges && status !== 'ACTIVE';
    if (stops && !stopWork) await this.warnIfWorking(id, before.user);

    await this.prisma.$transaction(async (tx) => {
      if (stops) {
        await this.users.closeSessions(tx, before.userId);
        await this.duty.release(tx, id, actor);
      }
      const after = await tx.driver.update({
        where: { id },
        data: {
          ...rest,
          status,
          birthDate: toDate(birthDate),
          hiredAt: toDate(hiredAt),
          leftOn: lastDay,
          user: {
            update: {
              email: email?.trim().toLowerCase(),
              firstName,
              lastName,
              phone,
              isActive: statusChanges ? status === 'ACTIVE' : undefined,
            },
          },
        },
        include: { user: INCLUDE.user },
      });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Driver', entityId: id, before, after }, tx);
    });
    if (statusChanges) await this.alerts.syncExpiry();
    return this.get(id);
  }

  async resetActivation(id: string, actor: AuthUser) {
    return this.users.resetActivation((await this.find(id)).userId, actor);
  }

  async setPhoto(id: string, file: UploadedFileData, actor: AuthUser) {
    await this.files.transaction(actor, async (tx, files) => {
      await lockRows(tx, 'Driver', [id]);
      await assertDriverFileOpen(tx, id);
      const before = await tx.driver.findUniqueOrThrow({ where: { id } });
      const photoId = await files.add(file, { ownerDriverId: id, imageOnly: true });
      const after = await tx.driver.update({ where: { id }, data: { photoId } });
      await files.remove(before.photoId);
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Driver', entityId: id, before, after }, tx);
    });
    return this.get(id);
  }

  /** Les jours d'après la sortie ne sont pas décomptés : une date trop tôt rendrait à tort des congés pris en fin de contrat. */
  private async warnLeavesAfter(driverId: string, exit: Date) {
    const leaves = await this.prisma.leave.findMany({
      where: { driverId, status: { in: ['PENDING', 'APPROVED'] }, endDate: { gt: exit } },
      orderBy: { endDate: 'desc' },
      select: { startDate: true, endDate: true },
    });
    if (!leaves.length) return;
    const [{ startDate, endDate }] = leaves;
    const found = leaves.length > 1 ? `${leaves.length} absences validées ou demandées vont` : 'Une absence validée ou demandée va';
    const message = `${found} au-delà du ${formatDay(exit)} (jusqu'au ${formatDay(endDate)}, depuis le ${formatDay(startDate)}). Si le contrat va jusque-là, la date de sortie est le dernier jour de congé ; sinon, ces jours ne seront pas décomptés`;
    throw new ConflictException({ statusCode: 409, code: 'LEAVES_AFTER_EXIT', message });
  }

  /** Suspendre ou sortir quelqu'un qui conduit : le bureau doit le savoir et le confirmer (`stopWork`). */
  private async warnIfWorking(id: string, { firstName, lastName }: { firstName: string; lastName: string }) {
    const [session, assignment, missions] = await Promise.all([
      this.prisma.dutySession.findFirst({ where: { driverId: id, status: { not: 'ENDED' } }, select: { assignment: { select: { truck: { select: { code: true } } } } } }),
      this.prisma.assignment.findFirst({ where: { driverId: id, status: { in: ['PLANNED', 'ACTIVE'] } }, orderBy: { startAt: 'asc' }, select: { truck: { select: { code: true } } } }),
      this.prisma.mission.count({ where: { driverId: id, status: { in: ['PLANNED', 'IN_PROGRESS'] } } }),
    ]);
    if (!session && !assignment) return;
    const code = (session?.assignment ?? assignment!).truck.code;
    const message = [
      session ? `${firstName} ${lastName} est en service avec le camion ${code} : son service et son affectation s'arrêteront maintenant` : `${firstName} ${lastName} est affecté au camion ${code} : son affectation s'arrêtera maintenant`,
      missions ? `${missions} mission${missions > 1 ? 's' : ''} à confier à quelqu'un d'autre` : '',
    ].filter(Boolean).join('. ');
    throw new ConflictException({ statusCode: 409, code: 'DRIVER_WORKING', message });
  }

  private async find(id: string) {
    const driver = await this.prisma.driver.findUnique({ where: { id }, include: INCLUDE });
    if (!driver) throw new NotFoundException('Conducteur introuvable');
    return driver;
  }
}

/** Met le compte à plat et ajoute le statut de chaque document. Le compteur de congés a sa propre route, réservée à la RH. */
function present({ user, documents, leaveBalance: _old, leaveOpeningDays: _days, leaveOpeningOn: _on, leaveOpeningUnit: _unit, ...driver }: DriverRow, thresholds: Thresholds) {
  const withStatus = documents.map((doc) => ({ ...doc, ...expiryStatus(doc.expiresAt, thresholds, undefined, doc.type) }));
  return { ...driver, ...user, documentStatus: worstStatus(withStatus.map((d) => d.status)), documents: withStatus };
}
