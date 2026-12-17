import { AppointmentKind, AppointmentStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { IsDay } from '../../common/validation';

/** Texte nettoyé : un champ vidé devient `null` (= effacé). */
const Clean = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value));
const Trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

// ---------- Rendez-vous ----------

export class CreateAppointmentDto {
  /** Un rendez-vous par conducteur (une session FCO peut en réunir plusieurs). */
  @IsArray() @ArrayNotEmpty() @ArrayUnique() @ArrayMaxSize(50) @IsUUID(undefined, { each: true })
  driverIds: string[];

  @IsEnum(AppointmentKind)
  kind: AppointmentKind;

  @Trim() @IsString() @MinLength(1) @MaxLength(120)
  subject: string;

  /** Instant du rendez-vous (ISO 8601). */
  @IsDateString()
  scheduledAt: string;

  @Clean() @IsOptional() @IsString() @MaxLength(160)
  location?: string | null;

  @Clean() @IsOptional() @IsString() @MaxLength(1000)
  notes?: string | null;

  /** Envoyer aussitôt au conducteur (message à lire et à acquitter). */
  @IsOptional() @IsBoolean()
  send?: boolean;
}

export class UpdateAppointmentDto {
  @IsOptional() @IsEnum(AppointmentKind)
  kind?: AppointmentKind;

  @IsOptional() @Trim() @IsString() @MinLength(1) @MaxLength(120)
  subject?: string;

  @IsOptional() @IsDateString()
  scheduledAt?: string;

  @Clean() @IsOptional() @IsString() @MaxLength(160)
  location?: string | null;

  @Clean() @IsOptional() @IsString() @MaxLength(1000)
  notes?: string | null;
}

export class CompleteAppointmentDto {
  /** Session FCO : le document renouvelé (celui du conducteur). Sans lui, l'API retient le document renouvelé depuis la planification. */
  @IsOptional() @IsUUID()
  documentId?: string;
}

export class CancelAppointmentDto {
  @Clean() @IsOptional() @IsString() @MaxLength(300)
  reason?: string | null;
}

/** Rendez-vous échu, clôturé « absent » : note facultative. */
export class AbsentAppointmentDto {
  @Clean() @IsOptional() @IsString() @MaxLength(300)
  note?: string | null;
}

/** Rendez-vous reporté : le nouveau rendez-vous reprend l'objet, le lieu et les précisions, sauf ce qui est indiqué ici. */
export class PostponeAppointmentDto {
  /** Nouvel instant (ISO 8601), dans le futur. */
  @IsDateString()
  scheduledAt: string;

  @Clean() @IsOptional() @IsString() @MaxLength(160)
  location?: string | null;

  @Clean() @IsOptional() @IsString() @MaxLength(1000)
  notes?: string | null;

  /** Motif du report, gardé sur l'ancien rendez-vous. */
  @Clean() @IsOptional() @IsString() @MaxLength(300)
  reason?: string | null;

  /** Envoyer aussitôt le nouveau rendez-vous au conducteur. */
  @IsOptional() @IsBoolean()
  send?: boolean;
}

export class ListAppointmentsDto extends PaginationDto {
  @IsOptional() @IsUUID()
  driverId?: string;

  @IsOptional() @IsEnum(AppointmentStatus)
  status?: AppointmentStatus;

  @IsOptional() @IsEnum(AppointmentKind)
  kind?: AppointmentKind;

  /** À venir (date future) ou à clôturer (statut « à venir » dont la date est passée). */
  @IsOptional() @IsIn(['upcoming', 'overdue'])
  when?: 'upcoming' | 'overdue';

  /** Jours de Paris, bornes comprises. */
  @IsOptional() @IsDay()
  from?: string;

  @IsOptional() @IsDay()
  to?: string;
}

export class ListFcoDto {
  /** due = échu ou à échéance proche ; planned = session planifiée ; unplanned = à planifier. */
  @IsOptional() @IsIn(['all', 'due', 'planned', 'unplanned'])
  view?: 'all' | 'due' | 'planned' | 'unplanned';
}

// ---------- Avertissements ----------

export class CreateWarningDto {
  @IsUUID()
  driverId: string;

  @Trim() @IsString() @MinLength(1) @MaxLength(200)
  reason: string;

  @Clean() @IsOptional() @IsString() @MaxLength(2000)
  description?: string | null;

  /** Date des faits (pas dans le futur). */
  @IsDay()
  occurredAt: string;

  /** Date de remise du document au conducteur, si remis. */
  @IsOptional() @IsDay()
  documentHandedOn?: string | null;

  /** Envoyer aussitôt au conducteur : l'avertissement n'est alors plus modifiable. */
  @IsOptional() @IsBoolean()
  send?: boolean;
}

export class UpdateWarningDto {
  @IsOptional() @Trim() @IsString() @MinLength(1) @MaxLength(200)
  reason?: string;

  @Clean() @IsOptional() @IsString() @MaxLength(2000)
  description?: string | null;

  @IsOptional() @IsDay()
  occurredAt?: string;

  @IsOptional() @IsDay()
  documentHandedOn?: string | null;
}

export class ListWarningsDto extends PaginationDto {
  @IsOptional() @IsUUID()
  driverId?: string;

  /** Par défaut : les avertissements non archivés. */
  @IsOptional() @IsIn(['active', 'archived', 'all'])
  view?: 'active' | 'archived' | 'all';
}

