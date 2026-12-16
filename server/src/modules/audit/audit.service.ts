import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/** Champs jamais écrits dans le journal. */
const SECRET_KEYS = new Set(['password', 'passwordHash', 'activationCodeHash', 'refreshTokenHash']);

export interface AuditEntry {
  actor: { id: string | null; ip: string | null };
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'LOGIN' | 'ACTIVATE' | 'REVOKE' | 'SEND';
  entity: string; // nom du modèle Prisma
  entityId?: string;
  before?: unknown;
  after?: unknown;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * À appeler à chaque création, modification ou suppression.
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

function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(
    JSON.stringify(value, (key, v) => {
      if (SECRET_KEYS.has(key)) return undefined;
      return typeof v === 'bigint' ? v.toString() : v;
    }),
  );
}
