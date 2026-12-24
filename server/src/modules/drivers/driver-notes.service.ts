import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { assertDriverFileOpen } from '../../common/driver-file';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

const INCLUDE = { author: { select: { id: true, firstName: true, lastName: true } } } satisfies Prisma.DriverNoteInclude;

@Injectable()
export class DriverNotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(driverId: string) {
    await this.driver(driverId);
    return this.prisma.driverNote.findMany({ where: { driverId }, orderBy: { createdAt: 'desc' }, include: INCLUDE });
  }

  async create(driverId: string, body: string, actor: AuthUser) {
    await assertDriverFileOpen(this.prisma, driverId);
    return this.prisma.$transaction(async (tx) => {
      const note = await tx.driverNote.create({ data: { driverId, authorId: actor.id, body }, include: INCLUDE });
      await this.audit.log({ actor, action: 'CREATE', entity: 'DriverNote', entityId: note.id, after: { driverId, body } }, tx);
      return note;
    });
  }

  async update(id: string, body: string, actor: AuthUser) {
    const before = await this.find(id);
    return this.prisma.$transaction(async (tx) => {
      const note = await tx.driverNote.update({ where: { id }, data: { body }, include: INCLUDE });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'DriverNote', entityId: id, before: { body: before.body }, after: { body } }, tx);
      return note;
    });
  }

  /** Supprimer efface aussi le texte recopié dans le journal : il n'y reste que qui, quand et sur quel conducteur. */
  async remove(id: string, actor: AuthUser) {
    const { driverId } = await this.find(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.driverNote.delete({ where: { id } });
      await tx.auditLog.updateMany({ where: { entity: 'DriverNote', entityId: id }, data: { before: { driverId }, after: Prisma.DbNull } });
      await this.audit.log({ actor, action: 'DELETE', entity: 'DriverNote', entityId: id, before: { driverId } }, tx);
    });
  }

  private async driver(id: string) {
    if (!(await this.prisma.driver.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Conducteur introuvable');
  }

  private async find(id: string) {
    const note = await this.prisma.driverNote.findUnique({ where: { id } });
    if (!note) throw new NotFoundException('Note introuvable');
    return note;
  }
}
