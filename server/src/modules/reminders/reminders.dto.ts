import { IsBoolean, IsEmail, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { IsDay, Optional } from '../../common/validation';

export const REMINDER_VIEWS = ['ALL', 'READY', 'WAITING', 'DISPUTE'] as const;

export class ListRemindersDto {
  /** READY : une relance peut partir aujourd'hui, ou un envoi est à vérifier ; WAITING : la prochaine est à venir ; DISPUTE : litige en cours. */
  @Optional() @IsIn(REMINDER_VIEWS)
  view?: (typeof REMINDER_VIEWS)[number];

  @IsOptional() @IsUUID()
  clientId?: string;
}

/** Texte relu et validé par le bureau. */
class ReminderTextDto {
  @IsString() @Matches(/^[^\r\n]*$/, { message: 'L’objet tient sur une seule ligne' }) @IsNotEmpty() @MaxLength(200)
  subject: string;

  @IsString() @IsNotEmpty() @MaxLength(4000)
  body: string;

  /** Reste dû affiché à l'écran, en centimes : si un règlement est arrivé entre-temps, l'envoi est refusé (409, BALANCE_CHANGED). */
  @IsInt() @Min(1)
  balanceDueCents: number;

  /** Ajoute les pénalités de retard (calcul indicatif) au détail des sommes dues. */
  @Optional() @IsBoolean()
  withPenalties: boolean = false;

  /** Ajoute l'indemnité forfaitaire de recouvrement (40 €). */
  @Optional() @IsBoolean()
  withFee: boolean = false;
}

export class SendReminderDto extends ReminderTextDto {
  /** 1 rappel, 2 relance, 3 relance ferme. La mise en demeure (4) ne s'envoie pas : voir `formal-notice`. */
  @IsInt() @Min(1) @Max(3)
  level: number;

  /** Par défaut : l'adresse e-mail du client. */
  @Optional() @IsEmail()
  to?: string;
}

export class FormalNoticeDto extends ReminderTextDto {}

export class DisputeDto {
  @IsString() @IsNotEmpty() @MaxLength(300)
  reason: string;
}

export class PostedDto {
  /** Jour où le courrier a été envoyé. */
  @IsDay()
  sentOn: string;
}

export class ResolveReminderDto {
  /** Vrai : le client l'a bien reçue. Faux : elle n'est pas partie, on peut la refaire. */
  @IsBoolean()
  sent: boolean;
}
