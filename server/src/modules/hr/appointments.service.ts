import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { parisMidnight, parisDay, addDays, toDate } from '../../common/dates';
import { assertDriverFileOpen } from '../../common/driver-file';
import { lockRows } from '../../common/lock';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MessagesService } from '../messages/messages.service';
import { AbsentAppointmentDto, CancelAppointmentDto, CompleteAppointmentDto, CreateAppointmentDto, ListAppointmentsDto, PostponeAppointmentDto, UpdateAppointmentDto } from './hr.dto';
import { DRIVER, MESSAGE, PERSON, ack, formatInstant } from './hr-common';

const INCLUDE = {
  driver: DRIVER,
  createdBy: PERSON,
  message: MESSAGE,
  document: { select: { id: true, type: true, expiresAt: true } },
  // Chaîne des reports : « reporté au… » sur l'ancien, « report du… » sur le nouveau
  postponedFrom: { select: { id: true, scheduledAt: true } },
  postponedTo: { select: { id: true, scheduledAt: true } },
} satisfies Prisma.AppointmentInclude;
type Row = Prisma.AppointmentGetPayload<{ include: typeof INCLUDE }>;

/** Types de documents que renouvelle une session FCO. */
export const FCO_DOCUMENTS = ['FCO', 'FIMO_CQC'] as const;

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly messages: MessagesService,
  ) {}

  async list({ driverId, status, kind, when, from, to, page, pageSize }: ListAppointmentsDto) {
    const now = new Date();
    const where: Prisma.AppointmentWhereInput = {
      driverId,
      // À venir ou à clôturer : toujours un rendez-vous « à venir » dans la base ; seule la date les distingue
      status: when ? 'PLANNED' : status,
      kind,
      AND: when ? [{ scheduledAt: when === 'overdue' ? { lte: now } : { gt: now } }] : undefined,
      scheduledAt: from || to ? { gte: from ? parisMidnight(toDate(from) as Date) : undefined, lt: to ? parisMidnight(addDays(toDate(to) as Date, 1)) : undefined } : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.appointment.findMany({
        where,
        include: INCLUDE,
        // À venir : le plus proche d'abord ; le reste : le plus récent d'abord
        orderBy: { scheduledAt: status === 'PLANNED' || when ? 'asc' : 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.appointment.count({ where }),
    ]);
    return { items: items.map(view), total, page, pageSize };
  }

  async get(id: string) {
    return view(await this.find(id));
  }

  /** Un rendez-vous par conducteur ; avec `send`, le message part dans la même opération (tout ou rien). */
  async create(dto: CreateAppointmentDto, actor: AuthUser) {
    const scheduledAt = new Date(dto.scheduledAt);
    await assertDriverFileOpen(this.prisma, dto.driverIds);
    if (dto.send) this.assertFuture(scheduledAt);
    const ids = await this.prisma.$transaction(async (tx) => {
      const created: string[] = [];
      for (const driverId of dto.driverIds) {
        const appointment = await tx.appointment.create({
          data: { driverId, kind: dto.kind, subject: dto.subject, scheduledAt, location: dto.location ?? null, notes: dto.notes ?? null, createdById: actor.id },
          include: INCLUDE,
        });
        await this.audit.log({ actor, action: 'CREATE', entity: 'Appointment', entityId: appointment.id, after: plain(appointment) }, tx);
        if (dto.send) await this.deliver(tx, appointment, actor);
        created.push(appointment.id);
      }
      return created;
    });
    const items = await this.prisma.appointment.findMany({ where: { id: { in: ids } }, include: INCLUDE, orderBy: { createdAt: 'asc' } });
    return items.map(view);
  }

  /** Modifiable tant qu'il est à venir. Un rendez-vous déjà envoyé et modifié se renvoie (`changedSinceSent`). */
  async update(id: string, dto: UpdateAppointmentDto, actor: AuthUser) {
    const data: Prisma.AppointmentUpdateInput = {
      kind: dto.kind,
      subject: dto.subject,
      scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
      location: dto.location,
      notes: dto.notes,
    };
    return this.prisma.$transaction(async (tx) => {
      const before = await this.planned(tx, id);
      const after = await tx.appointment.update({ where: { id }, data, include: INCLUDE });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Appointment', entityId: id, before: plain(before), after: plain(after) }, tx);
      return view(after);
    });
  }

  /** Envoie (ou renvoie) le rendez-vous au conducteur : un message qu'il acquitte par « lu et compris ». */
  async send(id: string, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.planned(tx, id);
      this.assertFuture(before.scheduledAt);
      await this.deliver(tx, before, actor);
      return view(await tx.appointment.findUniqueOrThrow({ where: { id }, include: INCLUDE }));
    });
  }

  /**
   * Rendez-vous tenu. Pour une session FCO, on le relie au document renouvelé du conducteur : celui qu'on indique,
   * sinon le document FCO / FIMO-CQC le plus récent déposé depuis la planification.
   */
  async complete(id: string, { documentId }: CompleteAppointmentDto, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.planned(tx, id);
      // « Effectué » ne se dit pas à l'avance : à partir du jour du rendez-vous seulement (jour de Paris)
      if (!dayReached(before.scheduledAt)) throw new ConflictException('Ce rendez-vous n\'a pas encore eu lieu : il ne peut être marqué effectué qu\'à partir du jour prévu');
      let linked: string | null = null;
      if (documentId) {
        const doc = await tx.driverDocument.findFirst({ where: { id: documentId, driverId: before.driverId, archivedAt: null } });
        if (!doc) throw new BadRequestException('Ce document n\'est pas un document en cours de ce conducteur');
        linked = doc.id;
      } else if (before.kind === 'FCO') {
        linked = (await renewedDocument(tx, before.driverId, before.createdAt, before.scheduledAt))?.id ?? null;
      }
      const after = await tx.appointment.update({ where: { id }, data: { status: 'DONE', doneAt: new Date(), documentId: linked }, include: INCLUDE });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Appointment', entityId: id, before: plain(before), after: plain(after) }, tx);
      return view(after);
    });
  }

  /** Rendez-vous échu où le conducteur ne s'est pas présenté. Avant la date, ce serait une annulation ou un report. */
  async absent(id: string, { note }: AbsentAppointmentDto, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.planned(tx, id);
      if (before.scheduledAt.getTime() > Date.now()) throw new ConflictException('Ce rendez-vous n\'a pas encore eu lieu : annulez-le ou reportez-le');
      const after = await tx.appointment.update({ where: { id }, data: { status: 'ABSENT', closedAt: new Date(), closeNote: note ?? null }, include: INCLUDE });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Appointment', entityId: id, before: plain(before), after: plain(after) }, tx);
      return view(after);
    });
  }

  /**
   * Reporte le rendez-vous : l'ancien passe « reporté », un nouveau rendez-vous lié est créé (même conducteur, nature, objet).
   * Le nouveau garde la date de planification d'origine (`createdAt`) : un document FCO déposé entre-temps reste reconnu comme renouvelé.
   */
  async postpone(id: string, dto: PostponeAppointmentDto, actor: AuthUser) {
    const scheduledAt = new Date(dto.scheduledAt);
    this.assertFuture(scheduledAt);
    return this.prisma.$transaction(async (tx) => {
      const before = await this.planned(tx, id);
      const closed = await tx.appointment.update({ where: { id }, data: { status: 'POSTPONED', closedAt: new Date(), closeNote: dto.reason ?? null }, include: INCLUDE });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Appointment', entityId: id, before: plain(before), after: plain(closed) }, tx);
      const created = await tx.appointment.create({
        data: {
          driverId: before.driverId,
          kind: before.kind,
          subject: before.subject,
          scheduledAt,
          location: dto.location === undefined ? before.location : dto.location,
          notes: dto.notes === undefined ? before.notes : dto.notes,
          createdById: actor.id,
          postponedFromId: id,
          createdAt: before.createdAt,
        },
        include: INCLUDE,
      });
      await this.audit.log({ actor, action: 'CREATE', entity: 'Appointment', entityId: created.id, after: plain(created) }, tx);
      if (dto.send) await this.deliver(tx, created, actor);
      return view(await tx.appointment.findUniqueOrThrow({ where: { id: created.id }, include: INCLUDE }));
    });
  }

  async cancel(id: string, { reason }: CancelAppointmentDto, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.planned(tx, id);
      const after = await tx.appointment.update({ where: { id }, data: { status: 'CANCELLED', cancelReason: reason ?? null }, include: INCLUDE });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Appointment', entityId: id, before: plain(before), after: plain(after) }, tx);
      return view(after);
    });
  }

  private async deliver(tx: Prisma.TransactionClient, appointment: Row, actor: AuthUser) {
    const user = appointment.driver.user;
    const body = [
      `Bonjour ${user.firstName},`,
      '',
      `Rendez-vous : ${appointment.subject}.`,
      `Le ${formatInstant(appointment.scheduledAt)}${appointment.location ? `, ${appointment.location}` : ''}.`,
      ...(appointment.notes ? ['', appointment.notes] : []),
      '',
      'Merci de confirmer que vous l\'avez lu en appuyant sur « Lu et compris ».',
    ].join('\n');
    const message = await this.messages.sendPrivate(tx, appointment.driverId, { subject: `Rendez-vous : ${appointment.subject}`, body }, actor);
    const sentAt = new Date();
    const after = await tx.appointment.update({ where: { id: appointment.id }, data: { messageId: message.id, sentAt }, include: INCLUDE });
    await this.audit.log({ actor, action: 'SEND', entity: 'Appointment', entityId: appointment.id, before: { messageId: appointment.messageId, sentAt: appointment.sentAt }, after: { messageId: message.id, sentAt } }, tx);
    return after;
  }

  /** Rendez-vous encore à venir, verrouillé puis relu : reporté et annulé au même instant, il ne garde qu'une seule issue. */
  private async planned(tx: Prisma.TransactionClient, id: string) {
    await lockRows(tx, 'Appointment', [id]);
    const appointment = await this.find(id, tx);
    if (appointment.status !== 'PLANNED') throw new ConflictException('Ce rendez-vous est déjà clos (effectué, annulé, absent ou reporté)');
    return appointment;
  }

  private async find(id: string, db: Prisma.TransactionClient = this.prisma) {
    const appointment = await db.appointment.findUnique({ where: { id }, include: INCLUDE });
    if (!appointment) throw new NotFoundException('Rendez-vous introuvable');
    return appointment;
  }

  private assertFuture(scheduledAt: Date) {
    if (scheduledAt.getTime() <= Date.now()) throw new ConflictException('Ce rendez-vous est passé : on n\'envoie qu\'un rendez-vous à venir');
  }
}

/** Document FCO / FIMO-CQC en cours déposé depuis une date (le renouvellement archive l'ancien et crée le nouveau). */
export const renewedDocument = (prisma: Prisma.TransactionClient, driverId: string, since: Date, scheduledAt: Date) =>
  prisma.driverDocument.findFirst({
    // Déposé depuis la planification, et qui expire après la session (sinon ce n'est pas un renouvellement)
    where: { driverId, type: { in: [...FCO_DOCUMENTS] }, archivedAt: null, createdAt: { gt: since }, expiresAt: { gt: scheduledAt } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, type: true, expiresAt: true },
  });

/** Le jour du rendez-vous (heure de Paris) est arrivé ou passé. */
const dayReached = (scheduledAt: Date) => parisDay(scheduledAt) <= parisDay(new Date());

/** Rendez-vous tel que l'écran l'affiche, avec l'accusé de réception du conducteur. */
export function view(a: Row) {
  const { message, updatedAt, ...rest } = a;
  const receipt = ack(message, a.driverId);
  return {
    ...rest,
    ack: receipt,
    // « À clôturer » : encore à venir dans la base, mais la date est passée
    overdue: a.status === 'PLANNED' && a.scheduledAt.getTime() <= Date.now(),
    // « Marquer effectué » possible à partir du jour du rendez-vous
    canComplete: a.status === 'PLANNED' && dayReached(a.scheduledAt),
    // Modifié après l'envoi : le conducteur a encore l'ancienne version, il faut renvoyer
    changedSinceSent: !!a.sentAt && a.status === 'PLANNED' && updatedAt.getTime() - a.sentAt.getTime() > 2000,
  };
}

const plain = (a: Row) => {
  const { driver: _driver, createdBy: _by, message: _m, document: _d, postponedFrom: _f, postponedTo: _t, ...fields } = a;
  return fields;
};
