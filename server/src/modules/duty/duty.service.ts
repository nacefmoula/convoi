import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DutySession, InspectionType, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { checkDriverDocuments } from '../../common/driver-documents-check';
import { lockAssignments } from '../../common/overlap';
import { PrismaService } from '../../prisma/prisma.service';
import { AssignmentFull, AssignmentsService, presentAssignment } from '../assignments/assignments.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { ListSessionsDto, StartDutyDto } from './duty.dto';

const ENTITY = 'DutySession';
const OPEN = { status: { not: 'ENDED' } } satisfies Prisma.DutySessionWhereInput;

const SESSION_INCLUDE = {
  driver: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
  assignment: {
    select: {
      id: true,
      truck: { select: { id: true, code: true, plate: true } },
      trailer: { select: { id: true, code: true, plate: true } },
    },
  },
} satisfies Prisma.DutySessionInclude;

@Injectable()
export class DutyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignments: AssignmentsService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** Tout ce que l'écran « Démarrer mon service » doit afficher, avec ce qui bloque. */
  async checks(driverId: string) {
    const [session, assignment, documents, blocking, thresholds, checklists] = await Promise.all([
      this.openSession(driverId),
      this.assignments.current(driverId),
      this.prisma.driverDocument.findMany({ where: { driverId, archivedAt: null } }),
      this.settings.blockingDocuments(),
      this.settings.documentThresholds(),
      this.settings.checklists(),
    ]);
    const documentChecks = checkDriverDocuments(documents, blocking, thresholds);
    const inspections = assignment ? await this.inspections(driverId, assignment) : null;

    const blockers: string[] = [];
    if (session) blockers.push('Un service est déjà en cours');
    if (!assignment) blockers.push('Aucune affectation en cours : choisissez un camion et une remorque');
    if (assignment) blockers.push(...(await this.vehicleBlockers(driverId, assignment)));
    for (const check of documentChecks.filter((c) => c.blocked)) {
      blockers.push(`${check.label} : ${check.status === 'MISSING' ? 'document manquant' : 'document expiré'}`);
    }
    if (assignment && inspections?.truck.required && !inspections.truck.done) {
      blockers.push(`État des lieux obligatoire : camion ${assignment.truck.code}`);
    }
    if (assignment?.trailer && inspections?.trailer?.required && !inspections.trailer.done) {
      blockers.push(`État des lieux obligatoire : remorque ${assignment.trailer.code}`);
    }

    return {
      assignment: assignment && presentAssignment(assignment),
      documents: documentChecks,
      inspections,
      checklists: { truck: checklists.truck, trailer: checklists.trailer },
      canStart: blockers.length === 0,
      blockers,
    };
  }

  async start(user: AuthUser, position: StartDutyDto) {
    const driverId = user.driverId!;
    const { canStart, blockers, assignment } = await this.checks(driverId);
    if (!canStart || !assignment) {
      throw new ConflictException({ statusCode: 409, message: blockers.join(' ; '), blockers });
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // L'exploitation a pu forcer ou modifier l'affectation depuis les contrôles
        await lockAssignments(tx);
        const { id, truckId, trailerId } = assignment;
        const fresh = await tx.assignment.findFirst({
          where: { id, truckId, trailerId, status: { in: ['PLANNED', 'ACTIVE'] }, endAt: { gt: new Date() } },
        });
        if (!fresh) throw new ConflictException("Votre affectation vient d'être modifiée : vérifiez votre camion");

        const session = await tx.dutySession.create({
          data: { driverId, assignmentId: assignment.id, deviceId: user.deviceId! },
        });
        if (fresh.status !== 'ACTIVE') {
          const after = await tx.assignment.update({ where: { id: assignment.id }, data: { status: 'ACTIVE' } });
          const entry = { entity: 'Assignment', entityId: assignment.id, before: { status: fresh.status }, after };
          await this.audit.log({ actor: user, action: 'UPDATE', ...entry }, tx);
        }
        await tx.gpsPosition.create({
          data: { ...position, dutySessionId: session.id, driverId, recordedAt: session.startedAt },
        });
        await this.audit.log({ actor: user, action: 'CREATE', entity: ENTITY, entityId: session.id, after: session }, tx);
      });
    } catch (error) {
      // Index « un seul service ouvert par conducteur » : deux appareils en même temps
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Un service est déjà en cours');
      }
      throw error;
    }
    return this.current(user);
  }

  /** Service ouvert du conducteur ; `thisDevice` : seul cet appareil envoie les positions. */
  async current(user: AuthUser) {
    const session = await this.openSession(user.driverId!);
    return { session: session && { ...session, thisDevice: session.deviceId === user.deviceId } };
  }

  async pause(user: AuthUser) {
    const session = await this.requireOpen(user.driverId!);
    if (session.status !== 'ACTIVE') throw new ConflictException('Le service est déjà en pause');
    await this.change(session, { status: 'PAUSED', pausedAt: new Date(), resumedAt: null }, user);
    return this.current(user);
  }

  async resume(user: AuthUser) {
    const session = await this.requireOpen(user.driverId!);
    if (session.status !== 'PAUSED') throw new ConflictException("Le service n'est pas en pause");
    await this.change(session, { status: 'ACTIVE', resumedAt: new Date() }, user);
    return this.current(user);
  }

  async end(user: AuthUser) {
    await this.finish(await this.requireOpen(user.driverId!), user);
  }

  async list(query: ListSessionsDto) {
    const where: Prisma.DutySessionWhereInput = { driverId: query.driverId, status: query.status };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.dutySession.findMany({
        where,
        include: SESSION_INCLUDE,
        orderBy: { startedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.dutySession.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** Clôture par l'exploitation (oubli, appareil perdu...). */
  async close(id: string, actor: AuthUser) {
    const session = await this.prisma.dutySession.findUnique({ where: { id } });
    if (!session) throw new NotFoundException('Service introuvable');
    if (session.status === 'ENDED') throw new ConflictException('Ce service est déjà terminé');
    await this.finish(session, actor);
    return this.prisma.dutySession.findUnique({ where: { id }, include: SESSION_INCLUDE });
  }

  private async finish(session: DutySession, actor: AuthUser) {
    await this.change(session, { status: 'ENDED', endedAt: new Date() }, actor);
    await this.assignments.closeExpired();
  }

  private async change(before: DutySession, data: Prisma.DutySessionUpdateInput, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const after = await tx.dutySession.update({ where: { id: before.id }, data });
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: before.id, before, after }, tx);
    });
  }

  private openSession(driverId: string) {
    return this.prisma.dutySession.findFirst({ where: { driverId, ...OPEN }, include: SESSION_INCLUDE });
  }

  private async requireOpen(driverId: string) {
    const session = await this.prisma.dutySession.findFirst({ where: { driverId, ...OPEN } });
    if (!session) throw new ConflictException('Aucun service en cours');
    return session;
  }

  private async vehicleBlockers(driverId: string, { truck, trailer, truckId, trailerId }: AssignmentFull) {
    const blockers = [truck, trailer]
      .filter((v) => v && v.status !== 'AVAILABLE')
      .map((v) => `${v!.code} est indisponible (maintenance, immobilisation ou retrait)`);
    const used = await this.prisma.dutySession.count({
      where: {
        ...OPEN,
        driverId: { not: driverId },
        assignment: { OR: [{ truckId }, ...(trailerId ? [{ trailerId }] : [])] },
      },
    });
    if (used) blockers.push('Le camion ou la remorque est utilisé par un autre conducteur en service');
    return blockers;
  }

  /**
   * État des lieux obligatoire si le camion (ou la remorque) n'est pas celui du dernier service ;
   * fait s'il en existe un de départ, signé, pour cette affectation.
   */
  private async inspections(driverId: string, assignment: AssignmentFull) {
    const [last, done] = await Promise.all([
      this.assignments.lastVehicles(driverId),
      this.prisma.inspection.findMany({
        where: {
          driverId,
          assignmentId: assignment.id,
          type: InspectionType.DEPARTURE,
          signedAt: { not: null },
        },
        select: { truckId: true, trailerId: true },
      }),
    ]);
    return {
      truck: {
        required: last.truckId !== assignment.truckId,
        done: done.some((i) => i.truckId === assignment.truckId),
      },
      trailer: assignment.trailerId
        ? {
            required: last.trailerId !== assignment.trailerId,
            done: done.some((i) => i.trailerId === assignment.trailerId),
          }
        : null,
    };
  }
}
