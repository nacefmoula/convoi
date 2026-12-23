import { Platform } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';

export class DeviceDto {
  /** Identifiant généré et conservé par l'application. */
  @IsString() @MinLength(8) @MaxLength(100)
  installationId: string;

  @IsString() @IsNotEmpty() @MaxLength(100)
  name: string;

  @IsEnum(Platform)
  platform: Platform;
}

export class LoginDto {
  /** @example admin@convoi.example */
  @IsEmail()
  email: string;

  /** @example Demo1234! */
  @IsString() @IsNotEmpty() @MaxLength(200)
  password: string;

  /** Obligatoire pour un conducteur (application mobile). */
  @IsOptional() @ValidateNested() @Type(() => DeviceDto)
  device?: DeviceDto;
}

export class ActivateDto {
  @IsEmail()
  email: string;

  /** Code d'activation remis par le bureau. */
  @IsString() @IsNotEmpty() @MaxLength(20)
  code: string;

  /** 8 caractères au moins, avec 3 des 4 familles (voir `passwordProblem`). */
  @IsString() @IsNotEmpty() @MaxLength(200)
  password: string;
}

export class ChangePasswordDto {
  @IsString() @IsNotEmpty() @MaxLength(200)
  currentPassword: string;

  @IsString() @IsNotEmpty() @MaxLength(200)
  newPassword: string;
}

export class RefreshDto {
  @IsString() @IsNotEmpty()
  refreshToken: string;
}
