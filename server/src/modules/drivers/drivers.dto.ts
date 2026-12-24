import { DriverStatus } from '@prisma/client';
import { IsBoolean, IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { IsDay, Optional } from '../../common/validation';

export class CreateDriverDto {
  /** Identifiant de connexion. */
  @IsEmail()
  email: string;

  @IsString() @IsNotEmpty() @MaxLength(80)
  firstName: string;

  @IsString() @IsNotEmpty() @MaxLength(80)
  lastName: string;

  @IsOptional() @IsString() @MaxLength(30)
  phone?: string;

  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(30)
  employeeNo?: string;

  @IsOptional() @IsDay()
  birthDate?: string;

  @IsOptional() @IsDay()
  hiredAt?: string;

  @IsOptional() @IsString() @MaxLength(40)
  contractType?: string;

  @IsOptional() @IsString() @MaxLength(300)
  address?: string;
}

export class UpdateDriverDto {
  @Optional() @IsEmail()
  email?: string;

  @Optional() @IsString() @IsNotEmpty() @MaxLength(80)
  firstName?: string;

  @Optional() @IsString() @IsNotEmpty() @MaxLength(80)
  lastName?: string;

  @IsOptional() @IsString() @MaxLength(30)
  phone?: string;

  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(30)
  employeeNo?: string;

  @IsOptional() @IsDay()
  birthDate?: string;

  @IsOptional() @IsDay()
  hiredAt?: string;

  @IsOptional() @IsString() @MaxLength(40)
  contractType?: string;

  @IsOptional() @IsString() @MaxLength(300)
  address?: string;

  /** Dernier jour du contrat, congés compris. */
  @IsOptional() @IsDay()
  leftOn?: string | null;

  /** Un conducteur suspendu ou sorti ne peut plus se connecter. */
  @Optional() @IsEnum(DriverStatus)
  status?: DriverStatus;

  /** Suspendu ou sorti alors qu'il est en service ou affecté : confirme que son service et ses affectations s'arrêtent maintenant. */
  @Optional() @IsBoolean()
  stopWork?: boolean;

  /** Des absences vont au-delà de la date de sortie : confirme qu'elles ne seront pas décomptées. */
  @Optional() @IsBoolean()
  leavesChecked?: boolean;
}

export class ListDriversDto extends PaginationDto {
  @IsOptional() @IsEnum(DriverStatus)
  status?: DriverStatus;

  @IsOptional() @IsString() @MaxLength(80)
  q?: string;
}
