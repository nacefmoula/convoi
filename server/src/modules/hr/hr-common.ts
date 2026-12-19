import { Prisma } from '@prisma/client';

/** Conducteur tel que les écrans RH l'affichent. */
export const DRIVER = { select: { id: true, status: true, user: { select: { firstName: true, lastName: true } } } } satisfies Prisma.DriverDefaultArgs;
export const PERSON = { select: { firstName: true, lastName: true } } as const;
/** Accusés du message envoyé : on ne garde que celui du conducteur concerné. */
export const MESSAGE = { select: { receipts: { select: { driverId: true, deliveredAt: true, readAt: true } } } } satisfies Prisma.MessageDefaultArgs;

export type AckState = 'NOT_SENT' | 'SENT' | 'DELIVERED' | 'READ';

/**
 * Accusé de réception d'un rendez-vous ou d'un avertissement : il se lit sur le message envoyé au conducteur,
 * « lu et compris » dans l'application. NOT_SENT = pas encore envoyé ; SENT = envoyé ; DELIVERED = reçu par l'application ; READ = lu et compris.
 */
export function ack(message: { receipts: { driverId: string; deliveredAt: Date | null; readAt: Date | null }[] } | null, driverId: string) {
  if (!message) return { state: 'NOT_SENT' as AckState, deliveredAt: null, readAt: null };
  const receipt = message.receipts.find((r) => r.driverId === driverId);
  const state: AckState = receipt?.readAt ? 'READ' : receipt?.deliveredAt ? 'DELIVERED' : 'SENT';
  return { state, deliveredAt: receipt?.deliveredAt ?? null, readAt: receipt?.readAt ?? null };
}

/** Date et heure en français, heure de Paris : « jeudi 14 janvier 2027 à 14:30 ». */
export const formatInstant = (instant: Date) =>
  new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'full', timeStyle: 'short' }).format(instant).replace(' à ', ' à ');
