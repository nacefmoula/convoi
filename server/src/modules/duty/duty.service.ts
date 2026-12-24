import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DutySession, InspectionType, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { checkDriverDocuments } from '../../common/driver-documents-check';
import { isPlausible } from '../../common/gps-distance';
import { lockRows } from '../../common/lock';
import { lockAssignments } from '../../common/overlap';
import { PrismaService } from '../../prisma/prisma.service';
import { AssignmentFull, AssignmentsService, assignmentForDriver } from '../assignments/assignments.service';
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
      assignment: assignment && assignmentForDriver(assignment),
      documents: documentChecks,
      inspections,
      checklists: { truck: checklists.truck, trailer: checklists.trailer },
      canStart: blockers.length === 0,
      blockers,
    };
  }

  async start(user: AuthUser, position: StartDutyDto) {
    const driverId = user.driverId!;
    if (!isPlausible(position)) throw new BadRequestException('Votre position n’est pas encore connue : attendez que le GPS trouve le signal, puis réessayez');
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

  async pause(user: AuthUser, at?: string) {
    await this.change({ driverId: user.driverId! }, user, async (tx, session) => {
      if (session.status !== 'ACTIVE') throw new ConflictException('Le service est déjà en pause');
      const pausedAt = momentOf(session, at);
      await tx.dutyPause.create({ data: { dutySessionId: session.id, startedAt: pausedAt } });
      await this.forgetPositions(tx, session.id, pausedAt);
      return { status: 'PAUSED', pausedAt, resumedAt: null };
    });
    return this.current(user);
  }

  async resume(user: AuthUser, at?: string) {
    await this.change({ driverId: user.driverId! }, user, async (tx, session) => {
      if (session.status !== 'PAUSED') throw new ConflictException("Le service n'est pas en pause");
      const resumedAt = momentOf(session, at);
      await this.closePause(tx, session.id, resumedAt);
      return { status: 'ACTIVE', resumedAt };
    });
    return this.current(user);
  }

  async end(user: AuthUser, at?: string) {
    await this.finish({ driverId: user.driverId! }, user, at);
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
    if (!(await this.prisma.dutySession.count({ where: { id } }))) throw new NotFoundException('Service introuvable');
    await this.finish({ id }, actor);
    return this.prisma.dutySession.findUnique({ where: { id }, include: SESSION_INCLUDE });
  }

  /**
   * Conducteur suspendu ou sorti : son service s'arrête et ses affectations se terminent, dans la transaction de l'appelant.
   * Il ne pourrait plus le faire lui-même (son compte est fermé), et le camion resterait refusé aux autres.
   */
  async release(tx: Prisma.TransactionClient, driverId: string, actor: AuthUser) {
    const open = await tx.dutySession.findFirst({ where: { driverId, ...OPEN } });
    if (open) await this.changeIn(tx, open.id, actor, (session) => this.ending(tx, session));
    await this.assignments.releaseDriver(tx, driverId, actor);
  }

  private async finish(which: { id: string } | { driverId: string }, actor: AuthUser, at?: string) {
    await this.change(which, actor, (tx, session) => this.ending(tx, session, at));
    await this.assignments.closeExpired();
  }

  private async ending(tx: Prisma.TransactionClient, session: DutySession, at?: string): Promise<Prisma.DutySessionUpdateInput> {
    const endedAt = momentOf(session, at);
    await this.closePause(tx, session.id, endedAt);
    await this.forgetPositions(tx, session.id, endedAt);
    return { status: 'ENDED', endedAt };
  }

  private closePause(tx: Prisma.TransactionClient, dutySessionId: string, endedAt: Date) {
    return tx.dutyPause.updateMany({ where: { dutySessionId, endedAt: null }, data: { endedAt } });
  }

  /** Pause ou fin envoyée en retard : une position prise après le geste ne doit pas être gardée. */
  private forgetPositions(tx: Prisma.TransactionClient, dutySessionId: string, after: Date) {
    return tx.gpsPosition.deleteMany({ where: { dutySessionId, recordedAt: { gt: after } } });
  }

  /** Change le service ouvert (celui du conducteur, ou celui donné). */
  private async change(
    which: { id: string } | { driverId: string },
    actor: AuthUser,
    decide: (tx: Prisma.TransactionClient, session: DutySession) => Promise<Prisma.DutySessionUpdateInput>,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const open = await tx.dutySession.findFirst({ where: { ...which, ...OPEN }, select: { id: true } });
      if (!open) throw new ConflictException('driverId' in which ? 'Aucun service en cours' : 'Ce service est déjà terminé');
      await this.changeIn(tx, open.id, actor, (session) => decide(tx, session));
    });
  }

  /** Relit le service sous verrou avant de le changer : une pause et une fin envoyées au même instant passent l'une après l'autre. */
  private async changeIn(
    tx: Prisma.TransactionClient,
    id: string,
    actor: AuthUser,
    decide: (session: DutySession) => Promise<Prisma.DutySessionUpdateInput>,
  ) {
    await lockRows(tx, 'DutySession', [id]);
    const before = await tx.dutySession.findUniqueOrThrow({ where: { id } });
    if (before.status === 'ENDED') throw new ConflictException('Ce service est déjà terminé');
    const after = await tx.dutySession.update({ where: { id }, data: await decide(before) });
    await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before, after }, tx);
  }

  private openSession(driverId: string) {
    return this.prisma.dutySession.findFirst({ where: { driverId, ...OPEN }, include: SESSION_INCLUDE });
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

/**
 * Heure d'un geste fait sans réseau, bornée entre le dernier changement du service et maintenant : l'horloge d'un téléphone
 * peut être fausse, et le geste ne doit jamais être refusé pour cela.
 */
function momentOf({ startedAt, pausedAt, resumedAt }: DutySession, at?: string): Date {
  const now = Date.now();
  const asked = at ? new Date(at).getTime() : now;
  const last = Math.max(...[startedAt, pausedAt, resumedAt].map((d) => d?.getTime() ?? 0));
  return new Date(Math.min(now, Math.max(asked, last)));
}
