import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/** Champs jamais écrits dans le journal. */
const SECRET_KEYS = ['password', 'passwordHash', 'activationCodeHash', 'refreshTokenHash'];
/** Positions GPS : dans le journal, elles survivraient à leur purge à 60 jours. */
const POSITION_KEYS = ['latitude', 'longitude', 'speedKmh', 'heading', 'accuracyM'];
const EXCLUDED = new Set([...SECRET_KEYS, ...POSITION_KEYS]);
/** Conducteur joint à une mission, une affectation… : son identifiant y est déjà, son nom survivrait à son anonymisation. */
const isJoinedDriver = (key: string, value: unknown) => key === 'driver' && typeof value === 'object' && value !== null && 'user' in value;

export interface AuditEntry {
  actor: { id: string | null; ip: string | null };
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'LOGIN' | 'LOGIN_BLOCKED' | 'ACTIVATE' | 'REVOKE' | 'SEND' | 'EXPORT' | 'ANONYMIZE';
  entity: string; // nom du modèle Prisma
  entityId?: string;
  before?: unknown;
  after?: unknown;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * À appeler à chaque création, modification ou suppression. Les secrets et les positions GPS sont retirés ici.
   * Passer la transaction `tx` pour que la trace et l'écriture réussissent ou échouent ensemble.
   */
  async log(entry: AuditEntry, tx: Prisma.TransactionClient = this.prisma) {
    await tx.auditLog.create({
      data: {
        userId: entry.actor.id,
        ip: entry.actor.ip,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId,
        before: toJson(entry.before),
        after: toJson(entry.after),
      },
    });
  }
}

/**
 * Valeur à afficher ou exporter : mêmes retraits qu'à l'écriture (secrets, positions GPS). Protège aussi d'une ancienne ligne
 * qui en contiendrait encore.
 */
export const forDisplay = (value: unknown): Prisma.JsonValue | null => (toJson(value) as Prisma.JsonValue | undefined) ?? null;

function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  const text = JSON.stringify(value, (key, v: unknown) => {
    if (EXCLUDED.has(key) || isJoinedDriver(key, v)) return undefined;
    return typeof v === 'bigint' ? v.toString() : v;
  });
  return JSON.parse(text) as Prisma.InputJsonValue;
}
