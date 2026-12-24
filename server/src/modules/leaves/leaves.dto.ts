import { LeaveStatus, LeaveType, LeaveUnit } from '@prisma/client';
import { IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { LeaveRules } from '../../common/leave-rights';
import { PaginationDto } from '../../common/pagination.dto';
import { RequestIdDto } from '../../common/resend';
import { IsDay, Optional, Trim } from '../../common/validation';

export class LeavePeriodDto {
  /** Premier jour d'absence. */
  @IsDay()
  startDate: string;

  /** Dernier jour d'absence, inclus. */
  @IsDay()
  endDate: string;
}

export class CountLeaveDto extends LeavePeriodDto {
  /** Congés payés : unité choisie par le bureau, et dépassement éventuel du solde. */
  @Optional() @IsEnum(LeaveType)
  type?: LeaveType;
}

export class CreateLeaveDto extends LeavePeriodDto {
  @IsEnum(LeaveType)
  type: LeaveType;

  @IsOptional() @IsString() @MaxLength(500)
  comment?: string;
}

export class ApproveLeaveDto {
  @IsOptional() @IsString() @MaxLength(500)
  note?: string;

  /** Arrêt maladie seulement : accident du travail ou maladie professionnelle (2,5 jours par mois au lieu de 2). */
  @Optional() @IsBoolean()
  workRelated?: boolean;
}

export class WorkRelatedDto {
  @IsBoolean()
  workRelated: boolean;
}

/** Refus ou annulation : le conducteur doit savoir pourquoi. */
export class RefuseLeaveDto {
  @IsString() @IsNotEmpty({ message: 'Indiquez le motif : le conducteur le verra' }) @MaxLength(500)
  note: string;
}

/** Congé validé écourté : reprise anticipée, ou arrêt maladie pendant le congé. */
export class ShortenLeaveDto {
  /** Nouveau dernier jour, avant l'ancien. */
  @IsDay()
  endDate: string;

  @IsString() @IsNotEmpty() @MaxLength(300)
  note: string;
}

export class ListLeavesDto extends PaginationDto {
  @IsOptional() @IsEnum(LeaveStatus)
  status?: LeaveStatus;

  @IsOptional() @IsUUID()
  driverId?: string;
}

/** Solde repris du bulletin de paie, dans l'unité des règles de congés. Les deux champs vides : calcul depuis la date d'entrée. */
export class LeaveOpeningDto {
  @ValidateIf((_, value) => value !== null) @IsNumber({ maxDecimalPlaces: 2 }) @Min(-60) @Max(200)
  days: number | null;

  @ValidateIf((_, value) => value !== null) @IsDay()
  on: string | null;
}

export class LeaveAdjustmentDto extends RequestIdDto {
  /** Positif : jours ajoutés ; négatif : jours retirés. */
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(-99) @Max(99)
  days: number;

  @Trim() @IsString() @IsNotEmpty({ message: 'Indiquez le motif de l’ajustement' }) @MaxLength(300)
  reason: string;

  /** Aujourd'hui par défaut. */
  @Optional() @IsDay()
  on?: string;
}

export class LeaveRulesDto implements LeaveRules {
  @IsEnum(LeaveUnit)
  unit: LeaveUnit;

  @IsInt() @Min(1) @Max(12)
  periodStartMonth: number;

  @IsIn(['KEEP', 'EXPIRE'])
  carryOver: 'KEEP' | 'EXPIRE';

  @IsInt() @Min(0) @Max(36)
  carryOverMonths: number;
}
