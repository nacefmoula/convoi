import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsDateString, IsUUID } from 'class-validator';
import type { AuthUser } from './auth/auth-user';
import { lockKey } from './lock';
import { Optional } from './validation';

/** Identifiant tiré par l'écran, gardé pour un nouvel essai : la réponse a pu se perdre alors que l'enregistrement était fait. */
export class RequestIdDto {
  @Optional() @IsUUID()
  requestId?: string;
}

/**
 * Clé enregistrée avec la ligne créée : un identifiant n'est reconnu que pour la personne qui l'a envoyé.
 * Deux envois simultanés passent l'un après l'autre, jusqu'à la fin de la transaction : le second trouve la ligne du premier.
 */
export async function requestKey(tx: Prisma.TransactionClient, requestId: string | undefined, actor: AuthUser) {
  if (!requestId) return undefined;
  const key = `${actor.id}:${requestId}`;
  await lockKey(tx, key);
  return key;
}

/** Date de dernière modification (`updatedAt`) du brouillon affiché à l'écran. */
export class SeenAtDto {
  @Optional() @IsDateString()
  seenAt?: string;
}

/** Brouillon modifié par quelqu'un d'autre depuis son affichage : on n'écrase pas son travail, on n'émet pas ce que personne n'a relu. */
export function assertSeen(seenAt: string | undefined, updatedAt: Date) {
  if (seenAt && new Date(seenAt).getTime() !== updatedAt.getTime()) {
    throw new ConflictException({
      statusCode: 409, code: 'DRAFT_CHANGED',
      message: 'Quelqu’un d’autre a modifié ce brouillon pendant que vous l’aviez ouvert. Rien n’a été enregistré : affichez sa version, puis reprenez.',
    });
  }
}
