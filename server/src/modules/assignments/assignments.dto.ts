import { AssignmentStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { IsDay, Optional } from '../../common/validation';

export class PeriodDto {
  /** Premier jour. @example 2026-12-16 */
  @IsDay()
  from: string;

  /** Dernier jour, inclus. @example 2026-12-19 */
  @IsDay()
  to: string;
}

export class CreateMyAssignmentDto extends PeriodDto {
  @IsUUID()
  truckId: string;

  @IsOptional() @IsUUID()
  trailerId?: string;
}

export class CreateAssignmentDto extends CreateMyAssignmentDto {
  @IsUUID()
  driverId: string;
}

export class ForceAssignmentDto extends CreateAssignmentDto {
  /** Motif obligatoire, conservé dans le journal. */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString() @IsNotEmpty() @MaxLength(500)
  reason: string;
}

export class UpdateAssignmentDto {
  @Optional() @IsUUID()
  truckId?: string;

  /** null retire la remorque. */
  @IsOptional() @IsUUID()
  trailerId?: string | null;

  @Optional() @IsDay()
  from?: string;

  @Optional() @IsDay()
  to?: string;
}

export class ListAssignmentsDto extends PaginationDto {
  @IsOptional() @IsUUID()
  driverId?: string;

  @IsOptional() @IsUUID()
  truckId?: string;

  @IsOptional() @IsUUID()
  trailerId?: string;

  @IsOptional() @IsEnum(AssignmentStatus)
  status?: AssignmentStatus;
}
