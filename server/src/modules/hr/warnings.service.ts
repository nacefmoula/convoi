import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { today, toDate } from '../../common/dates';
import { assertDriverFileOpen } from '../../common/driver-file';
import { lockRows } from '../../common/lock';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MessagesService } from '../messages/messages.service';
import { CreateWarningDto, ListWarningsDto, UpdateWarningDto } from './hr.dto';
import { DRIVER, MESSAGE, PERSON, ack } from './hr-common';

const INCLUDE = { driver: DRIVER, createdBy: PERSON, archivedBy: PERSON, message: MESSAGE } satisfies Prisma.WarningInclude;
type Row = Prisma.WarningGetPayload<{ include: typeof INCLUDE }>;

const fr = (day: Date) => day.toLocaleDateString('fr-FR', { timeZone: 'UTC' });

/**
 * Avertissements : simple enregistrement (date des faits, motif, document remis). Réservés à SUPER_ADMIN et RH.
 * Modifiables tant qu'ils n'ont pas été envoyés au conducteur ; ensuite, jamais : on peut seulement les archiver.
 * Aucune suppression.
 */
@Injectable()
export class WarningsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly messages: MessagesService,
  ) {}

  async list({ driverId, view: scope = 'active', page, pageSize }: ListWarningsDto) {
    const where: Prisma.WarningWhereInput = { driverId, ...(scope === 'active' ? { archivedAt: null } : scope === 'archived' ? { archivedAt: { not: null } } : {}) };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.warning.findMany({ where, include: INCLUDE, orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.warning.count({ where }),
    ]);
    return { items: items.map(view), total, page, pageSize };
  }

  async get(id: string) {
    return view(await this.find(id));
  }

  async create(dto: CreateWarningDto, actor: AuthUser) {
    const occurredAt = toDate(dto.occurredAt) as Date;
    if (occurredAt > today()) throw new BadRequestException('La date des faits ne peut pas être dans le futur');
    await assertDriverFileOpen(this.prisma, dto.driverId);
    const handed = toDate(dto.documentHandedOn) ?? null;
    return this.prisma.$transaction(async (tx) => {
      let warning = await tx.warning.create({
        data: { driverId: dto.driverId, reason: dto.reason, description: dto.description ?? null, occurredAt, documentHandedOn: handed, createdById: actor.id },
        include: INCLUDE,
      });
      await this.audit.log({ actor, action: 'CREATE', entity: 'Warning', entityId: warning.id, after: plain(warning) }, tx);
      if (dto.send) warning = await this.deliver(tx, warning, actor);
      return view(warning);
    });
  }

  /** Seulement avant l'envoi : un avertissement envoyé est figé (409 `WARNING_LOCKED`). */
  async update(id: string, dto: UpdateWarningDto, actor: AuthUser) {
    const occurredAt = dto.occurredAt ? (toDate(dto.occurredAt) as Date) : undefined;
    if (occurredAt && occurredAt > today()) throw new BadRequestException('La date des faits ne peut pas être dans le futur');
    return this.prisma.$transaction(async (tx) => {
      const before = await this.locked(tx, id);
      this.assertOpen(before);
      const after = await tx.warning.update({
        where: { id },
        data: { reason: dto.reason, description: dto.description, occurredAt, documentHandedOn: dto.documentHandedOn === undefined ? undefined : toDate(dto.documentHandedOn) },
        include: INCLUDE,
      });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Warning', entityId: id, before: plain(before), after: plain(after) }, tx);
      return view(after);
    });
  }

  /** Envoie l'avertissement au conducteur (une seule fois) : il le fige. */
  async send(id: string, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.locked(tx, id);
      this.assertOpen(before);
      return view(await this.deliver(tx, before, actor));
    });
  }

  /** Archive : l'avertissement reste lisible, mais sort de la liste courante. Pas de retour en arrière. */
  async archive(id: string, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.locked(tx, id);
      if (before.archivedAt) throw new ConflictException('Cet avertissement est déjà archivé');
      const after = await tx.warning.update({ where: { id }, data: { archivedAt: new Date(), archivedById: actor.id }, include: INCLUDE });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Warning', entityId: id, before: plain(before), after: plain(after) }, tx);
      return view(after);
    });
  }

  private async deliver(tx: Prisma.TransactionClient, warning: Row, actor: AuthUser) {
    const body = [
      `Bonjour ${warning.driver.user.firstName},`,
      '',
      `Avertissement concernant les faits du ${fr(warning.occurredAt)} : ${warning.reason}.`,
      ...(warning.description ? ['', warning.description] : []),
      ...(warning.documentHandedOn ? ['', `Un document vous a été remis le ${fr(warning.documentHandedOn)}.`] : []),
      '',
      'Merci de confirmer que vous l\'avez lu en appuyant sur « Lu et compris ». Cet avertissement est enregistré dans votre dossier.',
    ].join('\n');
    const message = await this.messages.sendPrivate(tx, warning.driverId, { subject: 'Avertissement', body }, actor);
    const sentAt = new Date();
    const after = await tx.warning.update({ where: { id: warning.id }, data: { messageId: message.id, sentAt }, include: INCLUDE });
    await this.audit.log({ actor, action: 'SEND', entity: 'Warning', entityId: warning.id, before: plain(warning), after: plain(after) }, tx);
    return after;
  }

  /** Verrouillé puis relu : envoyé deux fois au même instant, il ne part qu'une fois. */
  private async locked(tx: Prisma.TransactionClient, id: string) {
    await lockRows(tx, 'Warning', [id]);
    return this.find(id, tx);
  }

  private async find(id: string, db: Prisma.TransactionClient = this.prisma) {
    const warning = await db.warning.findUnique({ where: { id }, include: INCLUDE });
    if (!warning) throw new NotFoundException('Avertissement introuvable');
    return warning;
  }

  private assertOpen(warning: Row) {
    if (warning.archivedAt) throw new ConflictException('Cet avertissement est archivé');
    if (warning.sentAt) throw new ConflictException({ statusCode: 409, code: 'WARNING_LOCKED', message: 'Cet avertissement a été envoyé : il n\'est plus modifiable, seulement archivable' });
  }
}

function view(w: Row) {
  const { message, ...rest } = w;
  return { ...rest, locked: !!w.sentAt, ack: ack(message, w.driverId) };
}

const plain = (w: Row) => {
  const { driver: _driver, createdBy: _c, archivedBy: _a, message: _m, ...fields } = w;
  return fields;
};
