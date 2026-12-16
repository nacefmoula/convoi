import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WaybillStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { Allow, IsBoolean, IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { EmptyAsNull } from '../../common/validation';

const files = { type: 'array', items: { type: 'string', format: 'binary' } } as const;
const ToBoolean = () => Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value));

/** Formulaire multipart envoyé par le conducteur. */
export class CreateWaybillDto {
  /** Mission concernée : son client est repris. */
  @EmptyAsNull() @IsOptional() @IsUUID()
  missionId?: string | null;

  /** Numéro CMR lu sur le document. */
  @EmptyAsNull() @IsOptional() @IsString() @MaxLength(60)
  number?: string | null;

  /** Client en texte libre, si aucune mission ne correspond. */
  @EmptyAsNull() @IsOptional() @IsString() @MaxLength(200)
  clientHint?: string | null;

  @IsOptional() @ToBoolean() @IsBoolean()
  hasReserve?: boolean;

  /** Obligatoire avec une réserve. */
  @EmptyAsNull() @IsOptional() @IsString() @MaxLength(1000)
  reserveReason?: string | null;

  /** Pages dans l'ordre (JPEG ou PDF). */
  @Allow() @ApiProperty(files) pages?: unknown;
  /** Photos du chargement. */
  @Allow() @ApiPropertyOptional(files) cargo?: unknown;
  /** Photos de la réserve (au moins une si réserve). */
  @Allow() @ApiPropertyOptional(files) reserve?: unknown;
}

export class AssignWaybillDto {
  @IsUUID()
  clientId: string;

  @IsOptional() @IsUUID()
  contractId?: string | null;

  /** Absent : mission inchangée ; null : détachée. */
  @IsOptional() @IsUUID()
  missionId?: string | null;

  /** Corrige le numéro CMR lu par le conducteur. */
  @IsOptional() @IsString() @MaxLength(60)
  number?: string | null;
}

export class ListWaybillsDto extends PaginationDto {
  /** TO_ASSIGN : la boîte « à affecter ». */
  @IsOptional() @IsEnum(WaybillStatus)
  status?: WaybillStatus;

  @IsOptional() @IsUUID()
  clientId?: string;

  @IsOptional() @IsUUID()
  driverId?: string;

  @IsOptional() @ToBoolean() @IsBoolean()
  hasReserve?: boolean;

  /** false : lettres qui restent à facturer. */
  @IsOptional() @ToBoolean() @IsBoolean()
  invoiced?: boolean;
}
