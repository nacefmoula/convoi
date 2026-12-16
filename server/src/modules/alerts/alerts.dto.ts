import { ApiPropertyOptional } from '@nestjs/swagger';
import { AlertType, RequestStatus, SosNature } from '@prisma/client';
import { Allow, IsBoolean, IsEnum, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { ToBoolean } from '../../common/validation';

export class ListAlertsDto extends PaginationDto {
  @IsOptional() @IsEnum(AlertType)
  type?: AlertType;

  /** true : seulement celles qui ne peuvent pas attendre (SOS, GPS coupé). */
  @IsOptional() @ToBoolean() @IsBoolean()
  urgent?: boolean;

  /** Sans ce filtre, seules les alertes non closes sont renvoyées. */
  @IsOptional() @IsEnum(RequestStatus)
  status?: RequestStatus;

  @IsOptional() @IsUUID()
  driverId?: string;

  @IsOptional() @IsUUID()
  truckId?: string;

  @IsOptional() @IsUUID()
  trailerId?: string;
}

export class CloseAlertDto {
  @IsOptional() @IsString() @MaxLength(500)
  note?: string;
}

export class CreateSosDto {
  @IsEnum(SosNature)
  nature: SosNature;

  /** Position au moment de l'appel. Absente si le GPS ne répond pas : le SOS part quand même. */
  @IsOptional() @IsNumber() @IsLatitude()
  latitude?: number;

  @IsOptional() @IsNumber() @IsLongitude()
  longitude?: number;

  /** Identifiant choisi par l'application : renvoyer la même demande ne crée pas un second SOS. */
  @IsOptional() @IsUUID()
  requestId?: string;
}

export class SosPhotosDto {
  @Allow() @ApiPropertyOptional({ type: 'array', items: { type: 'string', format: 'binary' } })
  photos?: unknown;
}
