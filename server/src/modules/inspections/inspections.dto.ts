import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InspectionType } from '@prisma/client';
import { Type } from 'class-transformer';
import { Allow, IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { ToBoolean } from '../../common/validation';
import { PaginationDto } from '../../common/pagination.dto';

const file = { type: 'string', format: 'binary' } as const;
const files = { type: 'array', items: file } as const;

/** Formulaire multipart : les champs texte, puis les photos et la signature. */
export class CreateInspectionDto {
  @IsUUID()
  assignmentId: string;

  @ApiProperty({ enum: ['truck', 'trailer'] })
  @IsIn(['truck', 'trailer'])
  target: 'truck' | 'trailer';

  @IsOptional() @IsEnum(InspectionType)
  type?: InspectionType;

  /** Obligatoire pour un camion. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(9_999_999)
  mileageKm?: number;

  /** Le conducteur confirme un relevé inhabituel (plus de 5 000 km d'écart). */
  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  mileageConfirmed?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100)
  fuelPercent?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100)
  adBluePercent?: number;

  /** JSON : [{"code":"C1","ok":true}, ...] avec tous les points de la liste. */
  @IsString() @MaxLength(4000)
  checklist: string;

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  hasDamage?: boolean;

  @IsOptional() @IsString() @MaxLength(1000)
  comment?: string;

  /** Le même pour un renvoi après une coupure : un seul état des lieux. */
  @IsOptional() @IsUUID()
  requestId?: string;

  @Allow() @ApiProperty(file) signature?: unknown;
  @Allow() @ApiProperty(file) front?: unknown;
  @Allow() @ApiProperty(file) rear?: unknown;
  @Allow() @ApiProperty(file) left?: unknown;
  @Allow() @ApiProperty(file) right?: unknown;
  @Allow() @ApiPropertyOptional(files) damage?: unknown;
  @Allow() @ApiPropertyOptional(files) other?: unknown;
}

export class ListInspectionsDto extends PaginationDto {
  @IsOptional() @IsUUID()
  driverId?: string;

  @IsOptional() @IsUUID()
  truckId?: string;

  @IsOptional() @IsUUID()
  trailerId?: string;

  @IsOptional() @IsUUID()
  assignmentId?: string;
}
