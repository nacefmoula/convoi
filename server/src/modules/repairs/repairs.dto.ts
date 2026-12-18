import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BreakdownCategory, RequestStatus, VehicleStatus } from '@prisma/client';
import { Allow, IsBoolean, IsEnum, IsInt, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { ToBoolean } from '../../common/validation';

export type Target = 'truck' | 'trailer';

/** Demande d'entretien ou de petite réparation, sans urgence. */
export class AskMaintenanceDto {
  /** Le camion ou la remorque de l'affectation en cours. */
  @ApiProperty({ enum: ['truck', 'trailer'] })
  @IsIn(['truck', 'trailer'])
  target: Target;

  @IsString() @IsNotEmpty() @MaxLength(1000)
  description: string;

  /** Identifiant choisi par l'application : renvoyer la même demande ne la crée pas deux fois. */
  @IsOptional() @IsUUID()
  requestId?: string;
}

/** Formulaire multipart : photos facultatives dans « photos ». */
export class DeclareBreakdownDto extends AskMaintenanceDto {
  @IsEnum(BreakdownCategory)
  category: BreakdownCategory;

  /** Le véhicule ne peut plus rouler : il passe en « Immobilisé ». */
  @IsOptional() @ToBoolean() @IsBoolean()
  immobilized?: boolean;

  @Allow() @ApiPropertyOptional({ type: 'array', items: { type: 'string', format: 'binary' } })
  photos?: unknown;
}

export class ListRepairsDto extends PaginationDto {
  /** Sans ce filtre, tout l'historique. */
  @IsOptional() @IsEnum(RequestStatus)
  status?: RequestStatus;

  @IsOptional() @IsUUID()
  truckId?: string;

  @IsOptional() @IsUUID()
  trailerId?: string;
}

/** Demande créée par le parc, éventuellement à la suite d'une panne. */
export class CreateMaintenanceDto {
  @IsOptional() @IsUUID()
  truckId?: string;

  @IsOptional() @IsUUID()
  trailerId?: string;

  @IsOptional() @IsUUID()
  breakdownId?: string;

  @IsString() @IsNotEmpty() @MaxLength(1000)
  description: string;
}

export class CloseRepairDto {
  /** Ce qui a été fait ; le conducteur le verra. */
  @IsString() @IsNotEmpty({ message: 'Indiquez ce qui a été fait : le conducteur le verra' }) @MaxLength(1000)
  resolution: string;

  /** Coût de l'intervention HT, en centimes (le conducteur ne le voit pas). Il remplace le budget d'entretien estimé. */
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000)
  costHtCents?: number;
}

export class CloseBreakdownDto extends CloseRepairDto {
  /** Obligatoire si la panne immobilisait le véhicule : le parc dit s'il peut repartir. */
  @ApiPropertyOptional({ enum: ['AVAILABLE', 'IN_MAINTENANCE', 'IMMOBILIZED'] })
  @IsOptional() @IsIn(['AVAILABLE', 'IN_MAINTENANCE', 'IMMOBILIZED'])
  vehicleStatus?: VehicleStatus;
}
