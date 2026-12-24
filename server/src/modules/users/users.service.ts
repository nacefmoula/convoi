import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { newActivationCode } from '../../common/activation-code';
import { assertDriverFileOpen } from '../../common/driver-file';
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
  driver: { select: { id: true, status: true } },
} satisfies Prisma.UserSelect;

const DRIVER_LEFT = 'Ce conducteur est suspendu ou sorti : remettez-le « Actif » sur sa fiche pour rouvrir son compte';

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
    const activation = await newActivationCode();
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
    // Le statut du conducteur commande son compte : le rouvrir ici lui rendrait l'accès alors que sa fiche le dit suspendu ou sorti
    if (before.driver) await assertDriverFileOpen(this.prisma, before.driver.id);
    if (dto.isActive && before.driver && before.driver.status !== 'ACTIVE') throw new ConflictException(DRIVER_LEFT);
    // Dans l'autre sens aussi : fermer son compte ici laisserait son service ouvert et son camion bloqué
    if (dto.isActive === false && before.driver?.status === 'ACTIVE') {
      throw new ConflictException('Pour fermer l’accès d’un conducteur, passez-le « Suspendu » ou « Sorti » sur sa fiche : son service et son affectation s’arrêtent alors avec');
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
      // Rôle changé : l'écran ouvert garderait l'ancien menu. Il se reconnecte, avec ses nouveaux droits
      if (dto.isActive === false || roleChanges) await this.closeSessions(tx, id);
      const after = await tx.user.update({ where: { id }, data: dto, select: PUBLIC_FIELDS });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'User', entityId: id, before, after }, tx);
      return after;
    });
  }

  /** Nouveau code : l'ancien mot de passe ne fonctionne plus et les sessions sont fermées. */
  async resetActivation(id: string, actor: AuthUser) {
    if (id === actor.id) throw new BadRequestException('Vous ne pouvez pas réinitialiser votre propre compte');
    const { driver } = await this.get(id);
    if (driver && driver.status !== 'ACTIVE') throw new ConflictException(DRIVER_LEFT);
    const activation = await newActivationCode();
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
    await tx.session.deleteMany({ where: { userId } });
  }
}
