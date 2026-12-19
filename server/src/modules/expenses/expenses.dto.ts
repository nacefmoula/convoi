import { ApiProperty } from '@nestjs/swagger';
import { ExpenseCategory, ExpenseStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { Allow, ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { EmptyAsNull, IsDay } from '../../common/validation';

/** Formulaire multipart envoyé par le conducteur, avec la photo du justificatif dans « file ». */
export class CreateExpenseDto {
  /** Code d'une catégorie proposée (PEAGE, CARBURANT... ou une catégorie ajoutée dans les Paramètres) : `GET /me/expense-categories`. */
  @IsString() @Matches(/^[A-Z0-9_]{2,45}$/, { message: 'Catégorie invalide' })
  category: string;

  /** Montant TTC en euros ; la virgule est acceptée. */
  @Transform(({ obj, key }) => Number(String(obj[key]).trim().replace(',', '.')))
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false }, { message: 'Montant invalide : deux décimales au plus' })
  @Min(0.01) @Max(5000)
  amountTtc: number;

  /** TVA de la note, si le justificatif l'indique (facultatif) : le résultat de gestion en déduit le montant HT. */
  @EmptyAsNull() @IsOptional()
  @Transform(({ obj, key }) => (obj[key] == null || obj[key] === '' ? null : Number(String(obj[key]).trim().replace(',', '.'))))
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false }, { message: 'TVA invalide : deux décimales au plus' })
  @Min(0) @Max(5000)
  vatAmount?: number | null;

  @IsDay()
  spentAt: string;

  @EmptyAsNull() @IsOptional() @IsString() @MaxLength(500)
  comment?: string | null;

  /** Identifiant choisi par l'application : renvoyer la même note ne la crée pas deux fois. */
  @IsOptional() @IsUUID()
  requestId?: string;

  @Allow() @ApiProperty({ type: 'string', format: 'binary' })
  file?: unknown;
}

export class ListExpensesDto extends PaginationDto {
  @IsOptional() @IsEnum(ExpenseStatus)
  status?: ExpenseStatus;

  @IsOptional() @IsUUID()
  driverId?: string;

  /** Nom ou prénom du conducteur : la comptabilité n'a pas accès aux fiches conducteurs. */
  @IsOptional() @IsString() @MaxLength(80)
  q?: string;
}

/** Corps facultatif de la validation : la comptabilité peut compléter la TVA lue sur le justificatif. */
export class ApproveExpenseDto {
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2, allowNaN: false }, { message: 'TVA invalide : deux décimales au plus' })
  @Min(0) @Max(5000)
  vatAmount?: number;
}

export class RejectExpenseDto {
  @IsString() @IsNotEmpty({ message: 'Indiquez le motif : le conducteur le verra' }) @MaxLength(500)
  reason: string;
}

export class ReimburseDto {
  @IsArray() @ArrayNotEmpty() @ArrayUnique() @ArrayMaxSize(200) @IsUUID(undefined, { each: true })
  ids: string[];
}
