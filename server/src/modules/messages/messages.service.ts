import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { PaginationDto } from '../../common/pagination.dto';
import { requestKey } from '../../common/resend';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateMessageDto, ListMessagesDto } from './messages.dto';

const INCLUDE = {
  sender: { select: { firstName: true, lastName: true } },
  receipts: {
    select: {
      deliveredAt: true,
      readAt: true,
      driver: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
    },
    orderBy: [{ driver: { user: { lastName: 'asc' } } }, { driver: { user: { firstName: 'asc' } } }],
  },
} satisfies Prisma.MessageInclude;

/** Le conducteur voit son propre accusé, jamais celui des autres. */
const FOR_DRIVER = {
  readAt: true,
  message: {
    select: { id: true, subject: true, body: true, createdAt: true, sender: { select: { firstName: true, lastName: true } } },
  },
} satisfies Prisma.MessageReceiptSelect;

@Injectable()
export class MessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ---------- bureau ----------

  async send({ all, driverIds = [], subject, body, requestId }: CreateMessageDto, actor: AuthUser) {
    if (all && driverIds.length) throw new BadRequestException('Choisissez « tous » ou une liste de conducteurs, pas les deux');
    const drivers = await this.prisma.driver.findMany({
      where: { status: 'ACTIVE', id: all ? undefined : { in: driverIds } },
      select: { id: true },
    });
    if (!drivers.length) throw new NotFoundException('Aucun conducteur actif');
    if (!all && drivers.length !== driverIds.length) {
      throw new ConflictException('Un des conducteurs choisis est suspendu, sorti ou introuvable');
    }
    return this.prisma.$transaction(async (tx) => {
      const key = await requestKey(tx, requestId, actor);
      const known = key && (await tx.message.findUnique({ where: { requestId: key }, include: INCLUDE }));
      if (known) return view(known);
      const message = await tx.message.create({
        data: {
          requestId: key,
          senderId: actor.id,
          subject: subject || null,
          body,
          receipts: { create: drivers.map(({ id }) => ({ driverId: id })) },
        },
        include: INCLUDE,
      });
      const { sender: _sender, receipts, ...data } = message;
      const after = { ...data, driverIds: receipts.map((r) => r.driver.id) };
      await this.audit.log({ actor, action: 'CREATE', entity: 'Message', entityId: message.id, after }, tx);
      return view(message);
    });
  }

  /**
   * Message adressé à un seul conducteur, créé dans la transaction de l'appelant (rendez-vous, avertissement RH).
   * Confidentiel : le conducteur le lit et l'acquitte (« lu et compris ») comme tout message, mais il n'apparaît pas dans la messagerie de l'exploitation.
   */
  async sendPrivate(tx: Prisma.TransactionClient, driverId: string, { subject, body }: { subject: string; body: string }, actor: AuthUser) {
    const driver = await tx.driver.findUnique({ where: { id: driverId }, select: { status: true } });
    if (driver?.status !== 'ACTIVE') throw new ConflictException('Ce conducteur est suspendu, sorti ou introuvable : le message ne peut pas lui être envoyé');
    const message = await tx.message.create({
      data: { senderId: actor.id, subject, body, confidential: true, receipts: { create: [{ driverId }] } },
    });
    await this.audit.log({ actor, action: 'CREATE', entity: 'Message', entityId: message.id, after: { subject, body, driverIds: [driverId], confidential: true } }, tx);
    return message;
  }

  async list({ driverId, page, pageSize }: ListMessagesDto) {
    // Les messages confidentiels (RH) ne sont pas lus par l'exploitation
    const where: Prisma.MessageWhereInput = { confidential: false, ...(driverId ? { receipts: { some: { driverId } } } : {}) };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.message.findMany({
        where,
        include: INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.message.count({ where }),
    ]);
    return { items: items.map(view), total, page, pageSize };
  }

  async get(id: string) {
    const message = await this.prisma.message.findUnique({ where: { id }, include: INCLUDE });
    if (!message || message.confidential) throw new NotFoundException('Message introuvable');
    return view(message);
  }

  // ---------- conducteur ----------

  async mine(driverId: string, { page, pageSize }: PaginationDto) {
    const where = { driverId };
    const [receipts, total, unread] = await this.prisma.$transaction([
      this.prisma.messageReceipt.findMany({
        where,
        select: FOR_DRIVER,
        orderBy: { message: { createdAt: 'desc' } },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.messageReceipt.count({ where }),
      this.prisma.messageReceipt.count({ where: { driverId, readAt: null } }),
    ]);
    return { items: receipts.map(({ message, readAt }) => ({ ...message, readAt })), total, unread, page, pageSize };
  }

  /** L'application a reçu ces messages. Distinct de « lu » : le bureau sait si le téléphone est joignable. */
  async received(ids: string[], user: AuthUser) {
    await this.stamp({ driverId: user.driverId!, messageId: { in: ids }, deliveredAt: null }, { deliveredAt: new Date() }, user);
  }

  /** « J'ai lu et compris ». Renvoyé ou fait sur un second appareil : la première heure reste. */
  async read(messageId: string, user: AuthUser) {
    const driverId = user.driverId!;
    const key = { messageId_driverId: { messageId, driverId } };
    const receipt = await this.prisma.messageReceipt.findUnique({ where: key });
    if (!receipt) throw new NotFoundException('Message introuvable');
    const now = new Date();
    await this.stamp({ id: receipt.id, readAt: null }, { readAt: now, deliveredAt: receipt.deliveredAt ?? now }, user);
    const { message, readAt } = await this.prisma.messageReceipt.findUniqueOrThrow({ where: key, select: FOR_DRIVER });
    return { ...message, readAt };
  }

  /** Date les accusés qui remplissent encore la condition, et les journalise. */
  private async stamp(where: Prisma.MessageReceiptWhereInput, data: { deliveredAt?: Date; readAt?: Date }, user: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.messageReceipt.updateManyAndReturn({ where, data });
      for (const after of changed) {
        await this.audit.log({ actor: user, action: 'UPDATE', entity: 'MessageReceipt', entityId: after.id, after }, tx);
      }
    });
  }
}

const view = <T extends { receipts: { readAt: Date | null }[] }>(message: T) => ({
  ...message,
  readCount: message.receipts.filter((r) => r.readAt).length,
});
