import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DutyPause, DutySession } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { isPlausible } from '../../common/gps-distance';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PositionDto } from './gps.dto';
import { purgeOldPositions } from './purge';

const CLOCK_TOLERANCE_MS = 60_000; // décalage accepté entre l'horloge du téléphone et celle du serveur
const LATE_MS = 24 * 3_600_000; // service terminé : délai pour recevoir les positions restées dans le téléphone
const SYSTEM = { id: null, ip: null };
const POSITION = {
  latitude: true,
  longitude: true,
  speedKmh: true,
  heading: true,
  accuracyM: true,
  recordedAt: true,
} as const;

@Injectable()
export class GpsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(GpsService.name);
  private readonly lostAfterMs: number;
  private queue: Promise<unknown> = Promise.resolve();
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    // À l'arrêt, l'application envoie une position par minute : 3 minutes = 3 envois manqués
    this.lostAfterMs = Number(config.get('GPS_LOST_AFTER_SECONDS', 180)) * 1000;
  }

  async onApplicationBootstrap() {
    await purgeOldPositions(this.prisma);
    const every = (ms: number, task: () => Promise<unknown>) => {
      const timer = setInterval(() => void task().catch((e) => this.logger.error(e)), ms);
      timer.unref();
      this.timers.push(timer);
    };
    every(3_600_000, () => purgeOldPositions(this.prisma));
    every(30_000, () => this.checkLostSignals());
  }

  onModuleDestroy() {
    this.timers.forEach(clearInterval);
  }

  /**
   * Positions relevées pendant un service, depuis l'appareil qui l'a démarré. Envoyées en retard (zone sans réseau, service clos entre-temps,
   * nouveau service déjà ouvert), celles d'avant la fin comptent encore 24 h ; jamais celles d'après.
   */
  async receive(positions: PositionDto[], user: AuthUser) {
    const driverId = user.driverId!;
    const sessions = await this.prisma.dutySession.findMany({
      where: { driverId, OR: [{ status: { not: 'ENDED' } }, { deviceId: user.deviceId!, endedAt: { gte: new Date(Date.now() - LATE_MS) } }] },
      include: { pauses: true },
      orderBy: { startedAt: 'desc' },
    });
    const own = sessions.filter((session) => session.deviceId === user.deviceId);
    // Un point refusé est ignoré, le reste du lot est enregistré ; chacun rejoint le service pendant lequel il a été pris
    const kept = positions.flatMap((position) => {
      const recordedAt = new Date(position.recordedAt);
      // La tolérance d'horloge ne joue qu'à défaut : un point de la fin d'un service ne passe pas au suivant, commencé juste après
      const session = isPlausible(position) && (own.find((s) => recordedAt >= s.startedAt && duringService(s, recordedAt)) ?? own.find((s) => duringService(s, recordedAt)));
      return session ? [{ ...position, recordedAt, driverId, dutySessionId: session.id }] : [];
    });
    const open = sessions.find((session) => session.status !== 'ENDED');
    if (!kept.length && !open) throw new ConflictException("Aucun service en cours : aucune position n'est enregistrée");
    if (!kept.length && open?.deviceId !== user.deviceId) {
      throw new ForbiddenException('Le service a été démarré sur un autre appareil : lui seul envoie la position');
    }
    const { count } = await this.prisma.gpsPosition.createMany({
      data: kept,
      skipDuplicates: true, // un lot renvoyé après une coupure réseau
    });
    // Signal revenu : fermer tout de suite l'alerte « GPS coupé », sans attendre le contrôle périodique
    const lost = { driverId, type: 'GPS_LOST' as const, status: { not: 'CLOSED' as const } };
    if (count && (await this.prisma.alert.count({ where: lost }))) await this.checkLostSignals();
    return { received: positions.length, saved: count, ignored: positions.length - kept.length };
  }

  /** Conducteurs en service avec leur dernière position : la carte live. */
  async live() {
    await this.checkLostSignals();
    const sessions = await this.openSessions();
    return sessions.map(({ last, lost, session }) => ({
      sessionId: session.id,
      status: session.status,
      startedAt: session.startedAt,
      driver: {
        id: session.driver.id,
        firstName: session.driver.user.firstName,
        lastName: session.driver.user.lastName,
      },
      truck: session.assignment.truck,
      trailer: session.assignment.trailer,
      position: last,
      gpsLost: lost,
    }));
  }

  async track(sessionId: string) {
    const session = await this.prisma.dutySession.findUnique({
      where: { id: sessionId },
      select: { id: true, driverId: true, status: true, startedAt: true, endedAt: true },
    });
    if (!session) throw new NotFoundException('Service introuvable');
    const positions = await this.prisma.gpsPosition.findMany({
      where: { dutySessionId: sessionId },
      select: POSITION,
      orderBy: { recordedAt: 'asc' },
    });
    return { ...session, positions };
  }

  /** Ouvre une alerte « GPS coupé » par silence, et la ferme quand le signal revient. */
  checkLostSignals(): Promise<void> {
    const run = this.queue.then(() => this.applyLostSignals());
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async applyLostSignals() {
    const lost = (await this.openSessions()).filter((s) => s.lost);
    const wanted = new Map(lost.map((s) => [`gpsLost:${s.session.id}:${s.lastSignal.toISOString()}`, s]));

    const open = await this.prisma.alert.findMany({ where: { type: 'GPS_LOST', status: { not: 'CLOSED' } } });
    for (const before of open.filter((a) => !wanted.has(a.dedupeKey ?? ''))) {
      await this.prisma.$transaction(async (tx) => {
        const after = await tx.alert.update({
          where: { id: before.id },
          data: { status: 'CLOSED', closedAt: new Date(), resolutionNote: 'Fermée automatiquement : signal revenu, pause ou fin de service' },
        });
        await this.audit.log({ actor: SYSTEM, action: 'UPDATE', entity: 'Alert', entityId: before.id, before, after }, tx);
      });
    }

    const existing = await this.prisma.alert.findMany({
      where: { dedupeKey: { in: [...wanted.keys()] } },
      select: { dedupeKey: true },
    });
    const known = new Set(existing.map((a) => a.dedupeKey));
    for (const [dedupeKey, { session, lastSignal, last }] of wanted) {
      if (known.has(dedupeKey)) continue;
      const { firstName, lastName } = session.driver.user;
      const time = lastSignal.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
      await this.prisma.$transaction(async (tx) => {
        const created = await tx.alert.create({
          data: {
            type: 'GPS_LOST',
            title: `GPS coupé — ${firstName} ${lastName} (${session.assignment.truck.code})`,
            description: `Aucune position reçue depuis ${time}`,
            driverId: session.driverId,
            latitude: last?.latitude,
            longitude: last?.longitude,
            dedupeKey,
          },
        });
        await this.audit.log({ actor: SYSTEM, action: 'CREATE', entity: 'Alert', entityId: created.id, after: created }, tx);
      });
    }
  }

  private async openSessions() {
    const sessions = await this.prisma.dutySession.findMany({
      where: { status: { not: 'ENDED' } },
      include: {
        driver: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
        assignment: {
          select: {
            truck: { select: { id: true, code: true, plate: true } },
            trailer: { select: { id: true, code: true, plate: true } },
          },
        },
      },
      orderBy: { startedAt: 'asc' },
    });
    return Promise.all(
      sessions.map(async (session) => {
        const last = await this.prisma.gpsPosition.findFirst({
          where: { dutySessionId: session.id },
          select: POSITION,
          orderBy: { recordedAt: 'desc' },
        });
        const lastSignal = new Date(
          Math.max(...[session.startedAt, session.resumedAt, last?.recordedAt].map((d) => d?.getTime() ?? 0)),
        );
        // En pause, le suivi est volontairement suspendu
        const lost = session.status === 'ACTIVE' && Date.now() - lastSignal.getTime() > this.lostAfterMs;
        return { session, last, lastSignal, lost };
      }),
    );
  }
}

/** Vrai si la mesure a été prise pendant le service, hors de toute pause (la dernière comme les précédentes). */
function duringService({ startedAt, endedAt, pauses }: DutySession & { pauses: DutyPause[] }, at: Date): boolean {
  const time = at.getTime();
  if (time < startedAt.getTime() - CLOCK_TOLERANCE_MS || time > Date.now() + CLOCK_TOLERANCE_MS) return false;
  if (endedAt && at > endedAt) return false;
  return !pauses.some((pause) => at > pause.startedAt && (!pause.endedAt || at < pause.endedAt));
}
