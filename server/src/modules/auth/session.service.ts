import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { Session } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { lockKey } from '../../common/lock';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

type TokenKind = 'access' | 'refresh';

interface TokenPayload {
  sub: string; // utilisateur
  sid: string; // session
  tv: number; // version des sessions de l'utilisateur
  n?: number; // jeton d'accès : numéro du renouvellement qui l'a donné
  exp: number;
}

export interface Tokens {
  accessToken: string;
  /** Absent : le jeton de renouvellement que le client possède déjà reste le bon. */
  refreshToken?: string;
}

/** Deux onglets, ou deux requêtes, renouvellent parfois ensemble : l'ancien jeton reste accepté ce temps-là. */
const OVERLAP_MS = 60_000;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const expired = () => new UnauthorizedException('Session expirée, reconnectez-vous');

/**
 * Sessions ouvertes et jetons. Le jeton d'accès dure 15 minutes ; le jeton de renouvellement ne sert qu'une fois : chaque usage en donne
 * un nouveau. Présenté à nouveau alors que le client a bien reçu le suivant, il a été volé : la session se ferme.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Nouvelle connexion. Un appareil n'a qu'une session : la nouvelle remplace l'ancienne. */
  async open(user: { id: string; tokenVersion: number }, deviceId: string | null): Promise<Required<Tokens>> {
    const id = randomUUID();
    const refreshToken = await this.sign('refresh', { sub: user.id, sid: id, tv: user.tokenVersion });
    const data = { id, userId: user.id, deviceId, tokenHash: sha256(refreshToken), expiresAt: this.expiry(refreshToken) };
    await this.prisma.$transaction(async (tx) => {
      if (deviceId) await lockKey(tx, `session:${deviceId}`); // deux connexions en même temps : la dernière remplace l'autre
      await tx.session.deleteMany({ where: { OR: [{ userId: user.id, expiresAt: { lt: new Date() } }, ...(deviceId ? [{ deviceId }] : [])] } });
      await tx.session.create({ data });
    });
    return { accessToken: await this.sign('access', { sub: user.id, sid: id, tv: user.tokenVersion, n: 0 }), refreshToken };
  }

  /** Jeton d'accès → utilisateur. Un compte désactivé, un appareil révoqué ou une déconnexion prennent effet immédiatement. */
  async check(accessToken: string) {
    const { session, payload } = await this.read(accessToken, 'access');
    if (payload.n === session.rotation && !session.confirmedAt) {
      // Le client se sert de ce que le dernier renouvellement lui a donné : il l'a bien reçu, l'ancien jeton ne vaut plus rien
      await this.prisma.session.updateMany({ where: { id: session.id, rotation: session.rotation }, data: { confirmedAt: new Date() } });
    }
    const { user, device } = session;
    return { id: user.id, role: user.role, driverId: user.driver?.id ?? null, deviceId: device?.id ?? null };
  }

  /** Jeton de renouvellement → nouveaux jetons. */
  async renew(refreshToken: string): Promise<Tokens> {
    const { session, payload } = await this.read(refreshToken, 'refresh');
    const hash = sha256(refreshToken);
    if (hash === session.tokenHash) {
      const tokens = await this.rotate(session, payload, session.tokenHash);
      if (tokens) return tokens;
      return this.renew(refreshToken); // un autre onglet vient de renouveler : ce jeton est devenu l'ancien
    }
    if (hash !== session.previousHash) throw expired();
    if (Date.now() - session.rotatedAt.getTime() < OVERLAP_MS) {
      // Pas de numéro de renouvellement : ce client n'a peut-être jamais reçu le nouveau jeton
      return { accessToken: await this.sign('access', { sub: payload.sub, sid: session.id, tv: payload.tv }) };
    }
    if (!session.confirmedAt) {
      // La réponse s'est perdue (coupure de réseau) : on recommence, l'ancien jeton reste celui que le client possède
      const tokens = await this.rotate(session, payload, hash);
      if (tokens) return tokens;
    }
    await this.prisma.session.deleteMany({ where: { id: session.id } });
    await this.audit.log({ actor: { id: null, ip: null }, action: 'REVOKE', entity: 'Session', entityId: session.userId, after: { reason: 'Ancien jeton présenté à nouveau' } });
    throw expired();
  }

  /** null : un autre renouvellement est passé entre-temps. */
  private async rotate(session: Session, { sub, tv }: TokenPayload, owned: string): Promise<Required<Tokens> | null> {
    const refreshToken = await this.sign('refresh', { sub, sid: session.id, tv });
    const rotation = session.rotation + 1;
    const { count } = await this.prisma.session.updateMany({
      where: { id: session.id, rotation: session.rotation },
      data: { tokenHash: sha256(refreshToken), previousHash: owned, rotation, rotatedAt: new Date(), confirmedAt: null, expiresAt: this.expiry(refreshToken) },
    });
    if (!count) return null;
    if (session.deviceId) await this.prisma.device.updateMany({ where: { id: session.deviceId }, data: { lastSeenAt: new Date() } });
    return { accessToken: await this.sign('access', { sub, sid: session.id, tv, n: rotation }), refreshToken };
  }

  /** Vérifie la signature puis l'état actuel en base. */
  private async read(token: string, kind: TokenKind) {
    let payload: TokenPayload;
    try {
      payload = await this.jwt.verifyAsync<TokenPayload>(token, { secret: this.secret(kind) });
    } catch {
      throw expired();
    }
    const session = payload.sid
      ? await this.prisma.session.findUnique({ where: { id: payload.sid }, include: { device: true, user: { include: { driver: { select: { id: true, status: true } } } } } })
      : null;
    if (!session || session.userId !== payload.sub) throw expired();
    const { user, device } = session;
    if (!user.isActive || (user.driver && user.driver.status !== 'ACTIVE') || user.tokenVersion !== payload.tv) throw expired();
    // Un conducteur passe obligatoirement par un appareil identifié, et non révoqué
    if (device?.revokedAt || (user.role === 'CONDUCTEUR' && !device)) throw expired();
    return { session, payload };
  }

  private sign(kind: TokenKind, payload: Omit<TokenPayload, 'exp'>): Promise<string> {
    const ttl = kind === 'access' ? this.config.get<string>('JWT_ACCESS_TTL', '15m') : this.config.get<string>('JWT_REFRESH_TTL', '30d');
    return this.jwt.signAsync(payload, { secret: this.secret(kind), expiresIn: ttl as JwtSignOptions['expiresIn'], jwtid: randomUUID() });
  }

  private expiry(token: string) {
    return new Date(this.jwt.decode<TokenPayload>(token).exp * 1000);
  }

  private secret(kind: TokenKind): string {
    return this.config.getOrThrow<string>(kind === 'access' ? 'JWT_ACCESS_SECRET' : 'JWT_REFRESH_SECRET');
  }
}
