import { Role } from '@prisma/client';
import { IsBoolean, IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';

export class CreateUserDto {
  @IsEmail()
  email: string;

  @IsString() @IsNotEmpty() @MaxLength(80)
  firstName: string;

  @IsString() @IsNotEmpty() @MaxLength(80)
  lastName: string;

  @IsEnum(Role)
  role: Role;

  @IsOptional() @IsString() @MaxLength(30)
  phone?: string;
}

export class UpdateUserDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(80)
  firstName?: string;

  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(80)
  lastName?: string;

  @IsOptional() @IsString() @MaxLength(30)
  phone?: string;

  @IsOptional() @IsEnum(Role)
  role?: Role;

  @IsOptional() @IsBoolean()
  isActive?: boolean;
}

export class ListUsersDto extends PaginationDto {
  @IsOptional() @IsEnum(Role)
  role?: Role;

  /** Recherche dans le nom, le prénom ou l'e-mail. */
  @IsOptional() @IsString() @MaxLength(80)
  q?: string;
}
