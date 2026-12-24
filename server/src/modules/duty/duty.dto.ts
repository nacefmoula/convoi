import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsLatitude, IsLongitude, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { DutyStatus } from '@prisma/client';
import { PaginationDto } from '../../common/pagination.dto';

/** Position au moment de démarrer : sans GPS, pas de service. */
export class StartDutyDto {
  @Type(() => Number) @IsLatitude()
  latitude: number;

  @Type(() => Number) @IsLongitude()
  longitude: number;

  @IsOptional() @IsNumber() @Min(0) @Max(10_000)
  accuracyM?: number;
}

/** Pause, reprise ou fin de service. */
export class DutyStepDto {
  /** Heure réelle du geste, quand il a été fait sans réseau et part plus tard. Sans elle : maintenant. */
  @IsOptional() @IsDateString()
  at?: string;
}

export class ListSessionsDto extends PaginationDto {
  @IsOptional() @IsUUID()
  driverId?: string;

  @IsOptional() @IsEnum(DutyStatus)
  status?: DutyStatus;
}
