import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';

type TokenKind = 'access' | 'refresh';

interface TokenPayload {
  sub: string; // utilisateur
  tv: number; // version des sessions de l'utilisateur
  did?: string; // appareil (conducteurs seulement)
}

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** Émission et vérification des jetons. */
@Injectable()
export class SessionService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  sign(kind: TokenKind, userId: string, tokenVersion: number, deviceId: string | null): Promise<string> {
    const payload: TokenPayload = { sub: userId, tv: tokenVersion, ...(deviceId ? { did: deviceId } : {}) };
    const ttl =
      kind === 'access'
        ? this.config.get<string>('JWT_ACCESS_TTL', '15m')
        : this.config.get<string>('JWT_REFRESH_TTL', '30d');
    return this.jwt.signAsync(payload, {
      secret: this.secret(kind),
      expiresIn: ttl as JwtSignOptions['expiresIn'],
      jwtid: randomUUID(),
    });
  }

  /**
   * Vérifie la signature puis l'état actuel en base : un compte désactivé, un appareil
   * révoqué ou une déconnexion prennent effet immédiatement.
   */
  async check(token: string, kind: TokenKind) {
    const expired = new UnauthorizedException('Session expirée, reconnectez-vous');
    let payload: TokenPayload;
    try {
      payload = await this.jwt.verifyAsync<TokenPayload>(token, { secret: this.secret(kind) });
    } catch {
      throw expired;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { driver: { select: { id: true, status: true } } },
    });
    if (!user || !user.isActive || (user.driver && user.driver.status !== 'ACTIVE') || user.tokenVersion !== payload.tv) throw expired;

    let device = null;
    if (payload.did) {
      device = await this.prisma.device.findUnique({ where: { id: payload.did } });
      if (!device || device.revokedAt || !device.refreshTokenHash) throw expired;
    }
    // Un conducteur passe obligatoirement par un appareil identifié
    if (user.role === 'CONDUCTEUR' && !device) throw expired;

    return {
      user: { id: user.id, role: user.role, driverId: user.driver?.id ?? null, deviceId: device?.id ?? null },
      tokenVersion: user.tokenVersion,
      device,
    };
  }

  private secret(kind: TokenKind): string {
    return this.config.getOrThrow<string>(kind === 'access' ? 'JWT_ACCESS_SECRET' : 'JWT_REFRESH_SECRET');
  }
}
