import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { AuthUser } from '../../common/auth/auth-user';
import { hashPassword } from '../../common/password';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateUserDto, ListUsersDto, UpdateUserDto } from './users.dto';

/** Seuls champs renvoyés par l'API : jamais de mot de passe ni de code. */
const PUBLIC_FIELDS = {
  id: true,
  email: true,
  role: true,
  firstName: true,
  lastName: true,
  phone: true,
  isActive: true,
  activationExpiresAt: true,
  createdAt: true,
  driver: { select: { id: true } },
} satisfies Prisma.UserSelect;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans 0/O ni 1/I
const CODE_VALIDITY_DAYS = 7;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListUsersDto) {
    const contains = query.q ? { contains: query.q, mode: 'insensitive' as const } : undefined;
    const where: Prisma.UserWhereInput = {
      role: query.role,
      OR: contains ? [{ firstName: contains }, { lastName: contains }, { email: contains }] : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: PUBLIC_FIELDS,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async get(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: PUBLIC_FIELDS });
    if (!user) throw new NotFoundException('Utilisateur introuvable');
    return user;
  }

  /** Crée le compte sans mot de passe ; le code d'activation n'est affiché qu'une fois. */
  async create(dto: CreateUserDto, actor: AuthUser, driverData: Prisma.DriverCreateWithoutUserInput = {}) {
    const activation = await this.newActivationCode();
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          ...dto,
          email: dto.email.trim().toLowerCase(),
          ...activation.data,
          // Un compte conducteur a toujours sa fiche conducteur
          driver: dto.role === Role.CONDUCTEUR ? { create: driverData } : undefined,
        },
        select: PUBLIC_FIELDS,
      });
      await this.audit.log({ actor, action: 'CREATE', entity: 'User', entityId: created.id, after: created }, tx);
      return created;
    });
    return { user, activationCode: activation.code };
  }

  async update(id: string, dto: UpdateUserDto, actor: AuthUser) {
    const before = await this.get(id);
    const roleChanges = dto.role !== undefined && dto.role !== before.role;
    if (roleChanges && (dto.role === Role.CONDUCTEUR || before.role === Role.CONDUCTEUR)) {
      throw new BadRequestException('Un compte conducteur ne peut pas changer de rôle');
    }
    if (id === actor.id && (roleChanges || dto.isActive === false)) {
      throw new BadRequestException('Vous ne pouvez pas retirer vos propres droits');
    }

    return this.prisma.$transaction(async (tx) => {
      // Il doit toujours rester un SUPER_ADMIN actif : vérifié sous verrou, car deux administrateurs
      // qui se retirent leurs droits en même temps passeraient chacun la vérification.
      if (before.role === Role.SUPER_ADMIN && before.isActive && (roleChanges || dto.isActive === false)) {
        const admins = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "role" = 'SUPER_ADMIN' AND "isActive" = true ORDER BY "id" FOR UPDATE`;
        if (!admins.some((admin) => admin.id !== id)) throw new ConflictException('Il doit rester au moins un super administrateur actif');
      }
      if (dto.isActive === false) await this.closeSessions(tx, id);
      const after = await tx.user.update({ where: { id }, data: dto, select: PUBLIC_FIELDS });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'User', entityId: id, before, after }, tx);
      return after;
    });
  }

  /** Nouveau code : l'ancien mot de passe ne fonctionne plus et les sessions sont fermées. */
  async resetActivation(id: string, actor: AuthUser) {
    if (id === actor.id) throw new BadRequestException('Vous ne pouvez pas réinitialiser votre propre compte');
    await this.get(id);
    const activation = await this.newActivationCode();
    await this.prisma.$transaction(async (tx) => {
      await this.closeSessions(tx, id);
      await tx.user.update({ where: { id }, data: { ...activation.data, passwordHash: null } });
      await this.audit.log(
        { actor, action: 'UPDATE', entity: 'User', entityId: id, after: { activationCodeReset: true } },
        tx,
      );
    });
    return { activationCode: activation.code, activationExpiresAt: activation.data.activationExpiresAt };
  }

  async closeSessions(tx: Prisma.TransactionClient, userId: string) {
    await tx.user.update({ where: { id: userId }, data: { tokenVersion: { increment: 1 } } });
    await tx.device.updateMany({ where: { driver: { userId } }, data: { refreshTokenHash: null } });
  }

  private async newActivationCode() {
    const code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    return {
      code,
      data: {
        activationCodeHash: await hashPassword(code),
        activationExpiresAt: new Date(Date.now() + CODE_VALIDITY_DAYS * 24 * 3600 * 1000),
      },
    };
  }
}
