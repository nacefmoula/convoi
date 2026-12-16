import { LeaveStatus, LeaveType } from '@prisma/client';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { IsDay } from '../../common/validation';

export class LeavePeriodDto {
  /** Premier jour d'absence. */
  @IsDay()
  startDate: string;

  /** Dernier jour d'absence, inclus. */
  @IsDay()
  endDate: string;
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
}

/** Refus ou annulation : le conducteur doit savoir pourquoi. */
export class RefuseLeaveDto {
  @IsString() @IsNotEmpty({ message: 'Indiquez le motif : le conducteur le verra' }) @MaxLength(500)
  note: string;
}

export class ListLeavesDto extends PaginationDto {
  @IsOptional() @IsEnum(LeaveStatus)
  status?: LeaveStatus;

  @IsOptional() @IsUUID()
  driverId?: string;
}

export class LeaveBalanceDto {
  /** Nouveau solde de congés payés, en jours ouvrés. */
  @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(99)
  balance: number;
}
