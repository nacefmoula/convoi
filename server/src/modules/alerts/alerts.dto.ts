import { AlertType, RequestStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';

export class ListAlertsDto extends PaginationDto {
  @IsOptional() @IsEnum(AlertType)
  type?: AlertType;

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
