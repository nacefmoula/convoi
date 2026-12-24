import { BadRequestException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { DriverStatus, Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays } from '../../common/dates';
import { networkOf } from '../../common/network';
import { hashPassword, passwordProblem, verifyPassword } from '../../common/password';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ActivateDto, ChangePasswordDto, LoginDto } from './auth.dto';
import { LoginGuardService } from './login-guard.service';
import { SessionService, sha256 } from './session.service';

// Comparé quand le compte n'existe pas, pour que la durée de réponse ne le révèle pas
const DUMMY_HASH = `scrypt:${'0'.repeat(32)}:${'0'.repeat(128)}`;

/** Un conducteur suspendu ou sorti ne se connecte pas, quel que soit l'état de son compte. */
export const mayConnect = (user: { isActive: boolean; driver: { status: DriverStatus } | null }) =>
  user.isActive && (!user.driver || user.driver.status === 'ACTIVE');

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly guard: LoginGuardService,
  ) {}

  async login(dto: LoginDto, ip: string | null) {
    const email = dto.email.trim().toLowerCase();
    await this.guard.check(email, ip, () => this.knownNetwork(email, ip));
    const user = await this.prisma.user.findUnique({ where: { email }, include: { driver: { select: { id: true, status: true } } } });
    const passwordOk = await verifyPassword(dto.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !user.passwordHash || !mayConnect(user) || !passwordOk) {
      await this.refused(email, ip, user?.id);
      throw new UnauthorizedException('Identifiant ou mot de passe incorrect');
    }
    this.guard.succeeded(email, ip);

    const deviceId = user.role === Role.CONDUCTEUR ? await this.registerDevice(user.driver?.id, dto) : null;
    const accessToken = await this.sessions.sign('access', user.id, user.tokenVersion, deviceId);
    const refreshToken = await this.sessions.sign('refresh', user.id, user.tokenVersion, deviceId);
    if (deviceId) {
      await this.prisma.device.update({
        where: { id: deviceId },
        data: { refreshTokenHash: sha256(refreshToken), lastSeenAt: new Date() },
      });
    }
    await this.audit.log({ actor: { id: user.id, ip }, action: 'LOGIN', entity: 'User', entityId: user.id });

    return { accessToken, refreshToken, user: await this.profile(user.id) };
  }

  /** Les données appartiennent au conducteur : l'appareil n'est qu'un moyen de connexion. */
  private async registerDevice(driverId: string | undefined, { device }: LoginDto): Promise<string> {
    if (!driverId) throw new ForbiddenException('Aucune fiche conducteur associée à ce compte');
    if (!device) throw new BadRequestException("Les informations de l'appareil sont obligatoires pour un conducteur");

    const key = { driverId_installationId: { driverId, installationId: device.installationId } };
    const existing = await this.prisma.device.findUnique({ where: key });
    if (existing?.revokedAt) {
      throw new ForbiddenException("Cet appareil a été révoqué. Contactez l'exploitation.");
    }
    const saved = await this.prisma.device.upsert({
      where: key,
      create: { driverId, ...device },
      update: { name: device.name, platform: device.platform },
    });
    return saved.id;
  }

  async activate(dto: ActivateDto, ip: string | null) {
    const email = dto.email.trim().toLowerCase();
    await this.guard.check(email, ip, () => this.knownNetwork(email, ip));
    const user = await this.prisma.user.findUnique({ where: { email }, include: { driver: { select: { status: true } } } });
    const codeOk = await verifyPassword(dto.code.trim().toUpperCase(), user?.activationCodeHash ?? DUMMY_HASH);
    const expired = !user?.activationExpiresAt || user.activationExpiresAt < new Date();
    if (!user || !mayConnect(user) || !codeOk || expired) {
      await this.refused(email, ip, user?.id);
      throw new BadRequestException("Code d'activation invalide ou expiré");
    }
    const problem = passwordProblem(dto.password);
    if (problem) throw new BadRequestException(problem);
    this.guard.succeeded(email, ip);

    const passwordHash = await hashPassword(dto.password);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, activationCodeHash: null, activationExpiresAt: null },
      });
      await this.audit.log({ actor: { id: user.id, ip }, action: 'ACTIVATE', entity: 'User', entityId: user.id }, tx);
    });
  }

  /** Bureau : change son propre mot de passe. Les autres sessions du compte sont fermées, celle-ci continue avec les jetons renvoyés. */
  async changePassword(actor: AuthUser, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
    await this.guard.check(user.email, actor.ip, () => Promise.resolve(true)); // déjà connecté
    if (!user.passwordHash || !(await verifyPassword(dto.currentPassword, user.passwordHash))) {
      await this.refused(user.email, actor.ip, user.id);
      throw new BadRequestException('Le mot de passe actuel est incorrect');
    }
    const problem = passwordProblem(dto.newPassword) ?? (dto.newPassword === dto.currentPassword ? 'Choisissez un mot de passe différent de l’actuel' : null);
    if (problem) throw new BadRequestException(problem);

    const passwordHash = await hashPassword(dto.newPassword);
    const { tokenVersion } = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({ where: { id: user.id }, data: { passwordHash, tokenVersion: { increment: 1 } } });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'User', entityId: user.id, after: { passwordChanged: true } }, tx);
      return updated;
    });
    return {
      accessToken: await this.sessions.sign('access', user.id, tokenVersion, null),
      refreshToken: await this.sessions.sign('refresh', user.id, tokenVersion, null),
    };
  }

  async refresh(refreshToken: string) {
    const { user, tokenVersion, device } = await this.sessions.check(refreshToken, 'refresh');
    if (device && device.refreshTokenHash !== sha256(refreshToken)) {
      throw new UnauthorizedException('Session expirée, reconnectez-vous');
    }
    if (device) {
      await this.prisma.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
    }
    return { accessToken: await this.sessions.sign('access', user.id, tokenVersion, user.deviceId) };
  }

  /** Conducteur : déconnecte cet appareil. Bureau : ferme toutes les sessions du compte. */
  async logout(user: AuthUser) {
    if (user.deviceId) {
      await this.prisma.device.update({ where: { id: user.deviceId }, data: { refreshTokenHash: null } });
    } else {
      await this.prisma.user.update({ where: { id: user.id }, data: { tokenVersion: { increment: 1 } } });
    }
  }

  /**
   * Compte l'échec. Le journal garde celui qui bloque la connexion, pas chaque faute de frappe ; l'adresse e-mail tapée n'y est
   * jamais écrite (ce peut être un mot de passe saisi dans la mauvaise case).
   */
  private async refused(email: string, ip: string | null, userId?: string) {
    const blocked = this.guard.failed(email, ip);
    if (blocked && userId) await this.audit.log({ actor: { id: null, ip }, action: 'LOGIN_BLOCKED', entity: 'User', entityId: userId });
  }

  /** Ce compte s'est-il déjà ouvert depuis cette connexion Internet ces 90 derniers jours ? */
  private async knownNetwork(email: string, ip: string | null): Promise<boolean> {
    if (!ip) return false;
    const recent = await this.prisma.auditLog.findMany({
      where: { action: 'LOGIN', user: { email }, createdAt: { gte: addDays(new Date(), -90) }, ip: { not: null } },
      select: { ip: true },
      distinct: ['ip'],
    });
    return recent.some((entry) => networkOf(entry.ip) === networkOf(ip));
  }

  profile(userId: string) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        firstName: true,
        lastName: true,
        driver: { select: { id: true } },
      },
    });
  }
}
