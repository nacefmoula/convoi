import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { parisMidnight, addDays, toDate } from '../../common/dates';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MessagesService } from '../messages/messages.service';
import { CancelAppointmentDto, CompleteAppointmentDto, CreateAppointmentDto, ListAppointmentsDto, UpdateAppointmentDto } from './hr.dto';
import { DRIVER, MESSAGE, PERSON, ack, formatInstant } from './hr-common';

const INCLUDE = {
  driver: DRIVER,
  createdBy: PERSON,
  message: MESSAGE,
  document: { select: { id: true, type: true, expiresAt: true } },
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

  async list({ driverId, status, kind, from, to, page, pageSize }: ListAppointmentsDto) {
    const where: Prisma.AppointmentWhereInput = {
      driverId,
      status,
      kind,
      scheduledAt: from || to ? { gte: from ? parisMidnight(toDate(from) as Date) : undefined, lt: to ? parisMidnight(addDays(toDate(to) as Date, 1)) : undefined } : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.appointment.findMany({
        where,
        include: INCLUDE,
        // À venir : le plus proche d'abord ; le reste : le plus récent d'abord
        orderBy: { scheduledAt: status === 'PLANNED' ? 'asc' : 'desc' },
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
    const drivers = await this.prisma.driver.findMany({ where: { id: { in: dto.driverIds } }, select: { id: true } });
    if (drivers.length !== dto.driverIds.length) throw new NotFoundException('Conducteur introuvable');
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
    const before = await this.find(id);
    this.assertPlanned(before);
    const data: Prisma.AppointmentUpdateInput = {
      kind: dto.kind,
      subject: dto.subject,
      scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
      location: dto.location,
      notes: dto.notes,
    };
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.appointment.update({ where: { id }, data, include: INCLUDE });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Appointment', entityId: id, before: plain(before), after: plain(after) }, tx);
      return view(after);
    });
  }

  /** Envoie (ou renvoie) le rendez-vous au conducteur : un message qu'il acquitte par « lu et compris ». */
  async send(id: string, actor: AuthUser) {
    const before = await this.find(id);
    this.assertPlanned(before);
    this.assertFuture(before.scheduledAt);
    return this.prisma.$transaction(async (tx) => {
      await this.deliver(tx, before, actor);
      return view(await tx.appointment.findUniqueOrThrow({ where: { id }, include: INCLUDE }));
    });
  }

  /**
   * Rendez-vous tenu. Pour une session FCO, on le relie au document renouvelé du conducteur : celui qu'on indique,
   * sinon le document FCO / FIMO-CQC le plus récent déposé depuis la planification.
   */
  async complete(id: string, { documentId }: CompleteAppointmentDto, actor: AuthUser) {
    const before = await this.find(id);
    this.assertPlanned(before);
    let linked: string | null = null;
    if (documentId) {
      const doc = await this.prisma.driverDocument.findFirst({ where: { id: documentId, driverId: before.driverId, archivedAt: null } });
      if (!doc) throw new BadRequestException('Ce document n\'est pas un document en cours de ce conducteur');
      linked = doc.id;
    } else if (before.kind === 'FCO') {
      linked = (await renewedDocument(this.prisma, before.driverId, before.createdAt, before.scheduledAt))?.id ?? null;
    }
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.appointment.update({ where: { id }, data: { status: 'DONE', doneAt: new Date(), documentId: linked }, include: INCLUDE });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Appointment', entityId: id, before: plain(before), after: plain(after) }, tx);
      return view(after);
    });
  }

  async cancel(id: string, { reason }: CancelAppointmentDto, actor: AuthUser) {
    const before = await this.find(id);
    this.assertPlanned(before);
    return this.prisma.$transaction(async (tx) => {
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

  private async find(id: string) {
    const appointment = await this.prisma.appointment.findUnique({ where: { id }, include: INCLUDE });
    if (!appointment) throw new NotFoundException('Rendez-vous introuvable');
    return appointment;
  }

  private assertPlanned({ status }: { status: string }) {
    if (status !== 'PLANNED') throw new ConflictException('Ce rendez-vous est déjà clos (effectué ou annulé)');
  }

  private assertFuture(scheduledAt: Date) {
    if (scheduledAt.getTime() <= Date.now()) throw new ConflictException('Ce rendez-vous est passé : on n\'envoie qu\'un rendez-vous à venir');
  }
}

/** Document FCO / FIMO-CQC en cours déposé depuis une date (le renouvellement archive l'ancien et crée le nouveau). */
export const renewedDocument = (prisma: PrismaService, driverId: string, since: Date, scheduledAt: Date) =>
  prisma.driverDocument.findFirst({
    // Déposé depuis la planification, et qui expire après la session (sinon ce n'est pas un renouvellement)
    where: { driverId, type: { in: [...FCO_DOCUMENTS] }, archivedAt: null, createdAt: { gt: since }, expiresAt: { gt: scheduledAt } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, type: true, expiresAt: true },
  });

/** Rendez-vous tel que l'écran l'affiche, avec l'accusé de réception du conducteur. */
export function view(a: Row) {
  const { message, updatedAt, ...rest } = a;
  const receipt = ack(message, a.driverId);
  return {
    ...rest,
    ack: receipt,
    // Modifié après l'envoi : le conducteur a encore l'ancienne version, il faut renvoyer
    changedSinceSent: !!a.sentAt && a.status === 'PLANNED' && updatedAt.getTime() - a.sentAt.getTime() > 2000,
  };
}

const plain = (a: Row) => {
  const { driver: _driver, createdBy: _by, message: _m, document: _d, ...fields } = a;
  return fields;
};
